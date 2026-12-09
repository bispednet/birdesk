#!/usr/bin/env python3
"""Exercise the compiled birdesk native identity server using a disposable database."""
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

def run(binary):
    api_port, transport_port = free_port(), free_port()
    username, password = "birdesk-smoke-admin", secrets.token_urlsafe(36)
    with tempfile.TemporaryDirectory(prefix="birdesk-native-smoke-") as temp:
        env = os.environ | {"BIRDESK_ADMIN_USERNAME": username, "BIRDESK_ADMIN_PASSWORD": password,
                            "BIRDESK_BRIDGE_KEY": secrets.token_urlsafe(40), "REQUIRE_KX_V1":"Y", "RUST_LOG": "debug"}
        with open(Path(temp) / "native.log", "w+") as log:
            process = subprocess.Popen([str(binary), "--key", "_", "--api-port", str(api_port), "--port", str(transport_port)], cwd=temp, env=env, stdout=log, stderr=log)
            def request(path, body=None, token=None, method=None):
                headers = {"Content-Type": "application/json"}
                if token: headers["Authorization"] = "Bearer " + token
                request = urllib.request.Request(f"http://127.0.0.1:{api_port}{path}", None if body is None else json.dumps(body).encode(), headers=headers, method=method)
                try:
                    with urllib.request.urlopen(request, timeout=3) as response:
                        return response.status, json.loads(response.read())
                except urllib.error.HTTPError as error:
                    return error.code, {}
            try:
                login = {"username": username, "password": password, "id": "birdesk-smoke", "uuid": "birdesk-smoke"}
                for _ in range(100):
                    if process.poll() is not None:
                        log.seek(0); raise AssertionError("Native server failed to start: " + log.read()[-2000:])
                    try:
                        status, result = request("/api/login", login)
                        if status == 200: break
                    except (OSError, urllib.error.URLError): pass
                    time.sleep(0.1)
                else: raise AssertionError("Native API never became ready")
                token = result["access_token"]
                assert result["user"]["guid"] and result["user"]["active"] and result["user"]["admin"]
                assert request("/api/login", login | {"username": "admin", "password": "Hello,world!"})[0] == 401
                status, profile = request("/api/currentUser", {"id": "birdesk-smoke", "uuid": "birdesk-smoke"}, token)
                assert status == 200 and profile["guid"] == result["user"]["guid"] and profile["status"] == 1
                database = sqlite3.connect(Path(temp) / "db_v2.sqlite3")
                assert request("/api/user-list?current=1&pageSize=10", token=token)[0] == 200
                database.execute("UPDATE user SET role=0 WHERE name=?", (username,)); database.commit()
                assert request("/api/currentUser", {"id": "birdesk-smoke", "uuid": "birdesk-smoke"}, token)[1]["admin"] is False
                assert request("/api/user-list?current=1&pageSize=10", token=token)[0] in (401,403)
                assert request("/api/settings/config/oauth2", token=token)[0] in (401,403)
                assert request("/api/user", {"uuid":profile["guid"],"is_admin":True,"status":1}, token, "PUT")[0] == 200
                assert request("/api/currentUser", {"id":"birdesk-smoke","uuid":"birdesk-smoke"}, token)[1]["admin"] is False
                database.execute("UPDATE user SET status=0 WHERE name=?", (username,)); database.commit()
                assert request("/api/currentUser", {"id": "birdesk-smoke", "uuid": "birdesk-smoke"}, token)[0] == 401
                assert request("/api/login", login)[0] == 401
                database.close()
                log.flush(); log.seek(0)
                logged = log.read()
                hits = [line.replace(password, "<PASSWORD>").replace(token, "<TOKEN>") for line in logged.splitlines() if password in line or token in line]
                assert not hits, "Credential leaked into debug logs (redacted): " + " | ".join(hits)[:1500]
                print(json.dumps({"native_smoke": "passed", "checks": ["unique_bootstrap", "no_default_admin", "immutable_guid", "fresh_role", "demoted_admin_routes_denied", "self_promotion_denied", "disabled_cached_session_denied", "no_credentials_in_debug_logs"]}))
            finally:
                process.terminate()
                try: process.wait(timeout=5)
                except subprocess.TimeoutExpired: process.kill(); process.wait()

if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    run(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / "target/debug/birdesk-rendezvous")
