#!/usr/bin/env python3
"""Exercise native TCP/WS admission using real relay engine binaries and disposable state.

This verifies the server wire boundary, not a desktop capture/file transfer.
Only the small protobuf messages used here are encoded; no extra Python packages.
"""
import base64
import ctypes
import ctypes.util
import hashlib
import http.server
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid


def integer(n):
    out = bytearray()
    while n > 127:
        out.append((n & 127) | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def field(number, value):
    if isinstance(value, str):
        value = value.encode()
    return integer(number * 8 + 2) + integer(len(value)) + value


def parse(data):
    position, result = 0, {}

    def read_integer():
        nonlocal position
        out, shift = 0, 0
        while True:
            byte = data[position]
            position += 1
            out |= (byte & 127) << shift
            if byte < 128:
                return out
            shift += 7

    while position < len(data):
        tag = read_integer()
        if tag & 7 == 0:
            value = read_integer()
        elif tag & 7 == 2:
            size = read_integer()
            value = data[position:position + size]
            position += size
        else:
            raise AssertionError("Unexpected protobuf wire type")
        result[tag >> 3] = value
    return result


def exact(sock, count):
    out = b""
    while len(out) < count:
        part = sock.recv(count - len(out))
        if not part:
            raise EOFError("Connection closed")
        out += part
    return out


def tcp_send(sock, payload):
    size = len(payload)
    width = next(n for n in range(1, 5) if size < 1 << (8 * n - 2))
    sock.sendall((size * 4 + width - 1).to_bytes(width, "little") + payload)


def tcp_receive(sock):
    first = exact(sock, 1)
    width = (first[0] & 3) + 1
    size = int.from_bytes(first + exact(sock, width - 1), "little") >> 2
    assert size < 1_000_000
    return exact(sock, size)


class SecureConnection:
    """Client KX v1: verify both Ed25519 signatures, X25519 box, split XSalsa20 keys."""
    def __init__(self, port, public_key, picked=1):
        library = ctypes.util.find_library("sodium")
        assert library, "Install libsodium23 to run the real signed-handshake smoke"
        self.sodium = ctypes.CDLL(library)
        self.sodium.sodium_init()
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=4)
        self.sent, self.received = 0, 0
        exchange = parse(parse(tcp_receive(self.sock))[25])

        def verify(signed):
            signature, message = signed[:64], signed[64:]
            assert self.sodium.crypto_sign_verify_detached(signature, message, ctypes.c_ulonglong(len(message)), public_key) == 0
            return message

        remote_key = verify(exchange[1])
        signed_params = verify(exchange[3])
        assert signed_params.startswith(b"rdkx-params")
        params = parse(signed_params[len(b"rdkx-params"):])
        assert params[1] == remote_key and params[2] == exchange[2] == 1
        public, private = ctypes.create_string_buffer(32), ctypes.create_string_buffer(32)
        assert self.sodium.crypto_box_keypair(public, private) == 0
        secret, boxed = secrets.token_bytes(32), ctypes.create_string_buffer(48)
        assert self.sodium.crypto_box_easy(boxed, secret, ctypes.c_ulonglong(32), bytes(24), remote_key, private) == 0
        tcp_send(self.sock, field(25, field(1, public.raw) + field(1, boxed.raw) + integer(2 * 8) + integer(picked)))
        def derive(direction):
            transcript = b"rdkx-spl" + bytes([direction]) + struct.pack("<II", exchange[2], picked) + public.raw + remote_key
            return hashlib.blake2b(transcript, key=secret, digest_size=32).digest()
        self.send_key, self.receive_key = derive(1), derive(2)

    def send(self, payload):
        self.sent += 1
        nonce = self.sent.to_bytes(8, "little") + bytes(16)
        encrypted = ctypes.create_string_buffer(len(payload) + 16)
        assert self.sodium.crypto_secretbox_easy(encrypted, payload, ctypes.c_ulonglong(len(payload)), nonce, self.send_key) == 0
        tcp_send(self.sock, encrypted.raw)

    def receive(self):
        encrypted = tcp_receive(self.sock)
        self.received += 1
        nonce = self.received.to_bytes(8, "little") + bytes(16)
        payload = ctypes.create_string_buffer(len(encrypted) - 16)
        assert self.sodium.crypto_secretbox_open_easy(payload, encrypted, ctypes.c_ulonglong(len(encrypted)), nonce, self.receive_key) == 0
        return payload.raw

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.sock.close()


def websocket(port):
    sock = socket.create_connection(("127.0.0.1", port), timeout=4)
    key = base64.b64encode(secrets.token_bytes(16)).decode()
    sock.sendall((f"GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\n"
                  "Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\n"
                  f"Sec-WebSocket-Key: {key}\r\nX-Forwarded-For: 192.0.2.123\r\n\r\n").encode())
    headers = b""
    while not headers.endswith(b"\r\n\r\n"):
        headers += exact(sock, 1)
    expected = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
    assert b" 101 " in headers and expected in headers
    return sock


def ws_send(sock, payload):
    mask = secrets.token_bytes(4)
    size = len(payload)
    head = bytes([0x82, 0x80 | size]) if size < 126 else b"\x82\xfe" + struct.pack("!H", size)
    sock.sendall(head + mask + bytes(v ^ mask[i % 4] for i, v in enumerate(payload)))


def ws_receive(sock):
    opcode, size = exact(sock, 2)
    assert opcode == 0x82 and size & 128 == 0
    if size == 126:
        size = struct.unpack("!H", exact(sock, 2))[0]
    return exact(sock, size)


def port_range():
    # hbbs uses port-1, port and port+2; hbbr uses its port and port+2.
    for _ in range(100):
        port = secrets.randbelow(20_000) + 30_000
        held = []
        try:
            for candidate in range(port - 1, port + 5):
                sock = socket.socket()
                held.append(sock)
                sock.bind(("127.0.0.1", candidate))
            return port
        except OSError:
            pass
        finally:
            for sock in held:
                sock.close()
    raise AssertionError("No free native test ports")


def wait_port(port, process):
    for _ in range(150):
        assert process.poll() is None, "Native server exited during startup"
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=.2):
                return
        except OSError:
            time.sleep(.1)
    raise AssertionError("Native port never opened")


class RelayConnection:
    def __init__(self, host, port, ws=False):
        self.ws = ws
        self.sock = websocket(port + 2) if ws else socket.create_connection((host, port), timeout=4)

    def request(self, payload):
        (ws_send if self.ws else tcp_send)(self.sock, payload)

    def send_data(self, payload):
        ws_send(self.sock, payload) if self.ws else self.sock.sendall(payload)

    def receive_data(self, size):
        return ws_receive(self.sock) if self.ws else exact(self.sock, size)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.sock.close()


def closed_after_request(connection, payload):
    with connection() as relay:
        relay.request(payload)
        assert relay.sock.recv(1) == b"", "Unauthorized relay was not closed"


def run(binaries):
    checks = []
    bridge_key = secrets.token_urlsafe(40)
    policy_calls = []

    class Policy(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            policy_calls.append(body["device_id"])
            allowed = (self.headers.get("X-Birdesk-Bridge-Key") == bridge_key
                       and self.headers.get("Authorization") == "Bearer smoke-authorized"
                       and body["device_id"] == "123456")
            result = json.dumps({"allowed": allowed, "device_id": body["device_id"]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(result)))
            self.end_headers()
            self.wfile.write(result)

    policy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Policy)
    threading.Thread(target=policy.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory(prefix="birdesk-native-wire-") as temp:
        work = Path(temp)
        rendezvous_port, relay_port = port_range(), port_range()
        # Upstream hbbr reserves TCP loopback for its local administrative CLI.
        relay_host = os.environ.get("BIRDESK_SMOKE_RELAY_HOST") or socket.gethostbyname(socket.gethostname())
        api_port = rendezvous_port + 1
        env = os.environ | {"BIRDESK_ADMIN_USERNAME": "wire-smoke-admin",
                            "BIRDESK_ADMIN_PASSWORD": secrets.token_urlsafe(36),
                            "BIRDESK_AUTHZ_URL": f"http://127.0.0.1:{policy.server_port}/authorize",
                            "BIRDESK_BRIDGE_KEY": bridge_key,
                            "BIRDESK_GRANT_DB": str(work / "grants.sqlite3"),
                            "LOGGED_IN_ONLY": "Y", "REQUIRE_KX_V1": "Y", "RUST_LOG": "debug"}
        processes = []
        with (work / "native.log").open("w") as log:
            try:
                for name, args in [("birdesk-rendezvous", ["--key", "_", "--api-port", str(api_port), "--port", str(rendezvous_port)]),
                                   ("birdesk-relay-standalone", ["--key", "_", "--port", str(relay_port)])]:
                    processes.append(subprocess.Popen([str(binaries / name), *args], cwd=work, env=env, stdout=log, stderr=log))
                wait_port(rendezvous_port, processes[0])
                wait_port(relay_port, processes[1])
                relay_ws = relay_host.startswith("127.")
                if not relay_ws:
                    try:
                        with socket.create_connection((relay_host, relay_port), timeout=.5):
                            pass
                    except OSError:
                        # Some isolated executors have only a usable loopback interface.
                        # WS goes through the same admission/pairing code, without the TCP local CLI.
                        relay_ws = True
                connection = lambda: RelayConnection(relay_host, relay_port, relay_ws)
                public_key_text = (work / "id_ed25519.pub").read_text().strip()
                public_key = base64.b64decode(public_key_text)
                # The exact HTTP proxy message a modified desktop client could send.
                tunnel = field(27, field(1, "POST") + field(2, "/api/login") + field(4, "{}"))
                with SecureConnection(rendezvous_port, public_key) as secured:
                    secured.send(tunnel)
                    assert parse(parse(secured.receive())[28])[1] == 403
                with websocket(rendezvous_port + 2) as sock:
                    ws_send(sock, tunnel)
                    assert parse(parse(ws_receive(sock))[28])[1] == 403
                checks.append("native_api_tunnel_denied_tcp_and_websocket")
                with socket.create_connection(("127.0.0.1", rendezvous_port), timeout=4) as sock:
                    assert 25 in parse(tcp_receive(sock))
                    tcp_send(sock, tunnel)
                    assert sock.recv(1) == b""
                with SecureConnection(rendezvous_port, public_key, picked=0) as legacy:
                    assert legacy.sock.recv(1) == b""
                checks.append("plaintext_and_legacy_handshake_denied")
                for token, device in [("", "123456"), ("smoke-authorized", "654321")]:
                    with SecureConnection(rendezvous_port, public_key) as secured:
                        secured.send(field(8, field(1, device) + field(3, public_key_text) + field(5, token)))
                        response = parse(secured.receive())
                        assert b"not authorized" in parse(response[11])[7]
                checks.append("anonymous_and_wrong_target_punch_denied")
                relay_uuid = str(uuid.uuid4())

                def relay_request(device="123456", token=""):
                    return field(18, field(1, device) + field(2, relay_uuid) + field(6, public_key_text) + field(8, token))

                closed_after_request(connection, relay_request())
                checks.append("direct_ungranted_relay_denied")
                with SecureConnection(rendezvous_port, public_key) as secured:
                    secured.send(relay_request(token="smoke-authorized"))
                    # The target is intentionally absent: admission still creates the short grant.
                    for _ in range(30):
                        if (work / "grants.sqlite3").exists():
                            with sqlite3.connect(work / "grants.sqlite3") as db:
                                if db.execute("SELECT 1 FROM birdesk_relay_grant WHERE uuid=?", (relay_uuid,)).fetchone():
                                    break
                        time.sleep(.1)
                    else:
                        raise AssertionError("Authorized rendezvous request did not create its relay grant")
                assert policy_calls.count("123456") >= 1
                closed_after_request(connection, relay_request("654321"))
                checks.append("relay_grant_bound_to_device")
                with connection() as first:
                    first.request(relay_request())
                    time.sleep(.1)
                    with connection() as second:
                        second.request(relay_request())
                        marker = secrets.token_bytes(32)
                        first.send_data(marker)
                        assert second.receive_data(len(marker)) == marker
                checks.append("authorized_relay_pairs_and_transports_bytes")
                closed_after_request(connection, relay_request())
                checks.append("consumed_relay_grant_cannot_be_replayed")
                print(json.dumps({"native_transport_smoke": "passed", "relay_transport": "websocket_loopback" if relay_ws else "tcp_non_loopback", "checks": checks}))
            except Exception:
                log.flush()
                details = (work / "native.log").read_text()
                for secret in [env["BIRDESK_ADMIN_PASSWORD"], bridge_key]:
                    details = details.replace(secret, "<REDACTED>")
                print(details[-5000:], file=sys.stderr)
                raise
            finally:
                for process in processes:
                    process.terminate()
                for process in processes:
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
    policy.shutdown()
    policy.server_close()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    run(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / "target/debug")
