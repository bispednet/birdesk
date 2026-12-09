#!/usr/bin/env python3
"""Exercise the actual Rust monolith with disposable, synthetic data.
No external service, production database or real remote machine is contacted.
"""

from pathlib import Path
import base64, hashlib, hmac, importlib.util, json, os, secrets, socket, sqlite3, struct, subprocess, sys, tempfile, time, uuid
import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

ROOT = Path(__file__).resolve().parents[2]
checks = []


def check(name, value):
    if not value:
        raise AssertionError(name)
    checks.append(name)


def otp(secret):
    key = base64.b32decode(secret + "=" * ((8 - len(secret) % 8) % 8))
    msg = struct.pack(">Q", int(time.time()) // 30)
    b = hmac.new(key, msg, hashlib.sha1).digest()
    i = b[-1] & 15
    return f"{(int.from_bytes(b[i : i + 4], 'big') & 0x7FFFFFFF) % 1000000:06d}"


def main():
    binary = Path(
        os.environ.get("BIRDESK_TEST_BINARY", ROOT / "target/debug/birdesk-server")
    )
    output = Path(
        os.environ.get(
            "BIRDESK_TEST_REPORT", ROOT / ".qa/monolith-http.json"
        )
    )
    with tempfile.TemporaryDirectory(prefix="birdesk-http-test-") as tmp:
        data = Path(tmp)
        password = secrets.token_urlsafe(32)
        bridge = secrets.token_urlsafe(48)
        publisher = Ed25519PrivateKey.generate()
        publisher_pk = publisher.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        origin = "http://127.0.0.1:28090"
        env = os.environ | {
            "BIRDESK_DATA_DIR": str(data),
            "BIRDESK_PUBLIC_URL": origin,
            "BIRDESK_ENV": "development",
            "BIRDESK_HTTP_BIND": "127.0.0.1:28090",
            "BIRDESK_NATIVE_API_URL": "http://127.0.0.1:28114",
            "BIRDESK_RENDEZVOUS_PORT": "28116",
            "BIRDESK_RELAY_HOST": "127.0.0.1",
            "BIRDESK_SECRET_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
            "BIRDESK_BRIDGE_KEY": bridge,
            "BIRDESK_ADMIN_USERNAME": "qa-owner",
            "BIRDESK_ADMIN_PASSWORD": password,
            "BIRDESK_REQUIRE_MFA": "true",
            "RUST_LOG": "error",
        }
        env["BIRDESK_RELEASE_PUBLIC_KEY"] = base64.b64encode(publisher_pk).decode()
        log = (data / "server.log").open("w")
        p = subprocess.Popen([str(binary)], env=env, stdout=log, stderr=log)
        try:
            client = httpx.Client(base_url=origin, timeout=10, trust_env=False)
            for _ in range(120):
                if p.poll() is not None:
                    log.flush()
                    raise RuntimeError(
                        "Monolith exited: " + (data / "server.log").read_text()[-2500:]
                    )
                try:
                    if client.get("/readyz").status_code == 200:
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(0.15)
            else:
                raise RuntimeError("Monolith startup timed out")
            check("single monolith process remains running", p.poll() is None)
            children = Path(f"/proc/{p.pid}/task/{p.pid}/children")
            if children.is_file():
                check(
                    "single process has no child backend processes",
                    not children.read_text().strip(),
                )
            check(
                "health identifies Rust monolith",
                client.get("/healthz").json()["runtime"] == "rust-monolith",
            )
            check("embedded public portal", client.get("/").status_code == 200)
            check(
                "embedded technician UI", client.get("/smartassist/").status_code == 200
            )
            check(
                "legacy tracking path resolves",
                client.get("/smartassist/track").status_code == 200,
            )
            check(
                "unknown API never serves HTML",
                client.get("/smartassist/api/unknown").status_code == 404,
            )
            check(
                "anonymous management is denied",
                client.get("/smartassist/api/stats").status_code == 401,
            )
            check(
                "anonymous remote inventory denied",
                client.get("/birdesk/v2/devices").status_code == 401,
            )
            check(
                "internal gate rejects missing bridge key",
                client.post(
                    "/birdesk/v1/internal/authorize", json={"device_id": "900123456"}
                ).status_code
                == 401,
            )
            check(
                "bad credentials denied",
                client.post(
                    "/birdesk/v1/auth/login",
                    json={"username": "qa-owner", "password": "invalid"},
                ).status_code
                == 401,
            )
            login = client.post(
                "/birdesk/v1/auth/login",
                json={"username": "qa-owner", "password": password},
            )
            check(
                "native authority authenticates browser",
                login.status_code == 200 and "user" in login.json(),
            )
            me = login.json()
            csrf = {"X-CSRF-Token": me["csrf_token"]}
            actor = me["user"]["id"]
            check(
                "cookie path covers entire management API",
                "Path=/" in login.headers.get("set-cookie", "")
                and "HttpOnly" in login.headers.get("set-cookie", ""),
            )
            check(
                "mandatory MFA exposes enrollment-only session",
                me.get("mfa_enrollment_required") is True,
            )
            check(
                "business data blocked before MFA enrollment",
                client.get("/smartassist/api/stats").status_code == 403,
            )
            check(
                "MFA enrollment without CSRF denied",
                client.post("/birdesk/v1/mfa/enroll/start", json={}).status_code == 403,
            )
            check(
                "cross origin denied",
                client.post(
                    "/birdesk/v1/mfa/enroll/start",
                    headers=csrf | {"Origin": "https://foreign.invalid"},
                    json={},
                ).status_code
                == 403,
            )
            enrollment = client.post(
                "/birdesk/v1/mfa/enroll/start", headers=csrf, json={}
            ).json()
            confirmed = client.post(
                "/birdesk/v1/mfa/enroll/confirm",
                headers=csrf,
                json={"code": otp(enrollment["secret"])},
            )
            check(
                "MFA confirmation succeeds",
                confirmed.status_code == 200 and confirmed.json()["enabled"],
            )
            codes = confirmed.json()["recovery_codes"]
            check("eight one-time recovery codes", len(codes) == 8)
            check(
                "enrollment revokes old cookie",
                client.get("/birdesk/v1/auth/me").status_code == 401,
            )
            challenge = client.post(
                "/birdesk/v1/auth/login",
                json={"username": "qa-owner", "password": password},
            ).json()
            check(
                "MFA returns challenge without access token",
                challenge.get("mfa_required") and "access_token" not in challenge,
            )
            renewed = client.post(
                "/birdesk/v1/auth/login",
                json={"challenge": challenge["challenge"], "code": codes[0]},
            )
            check("recovery code authenticates once", renewed.status_code == 200)
            check(
                "MFA-authenticated SmartAssist available",
                client.get("/smartassist/api/stats").status_code == 200,
            )
            csrf = {"X-CSRF-Token": renewed.json()["csrf_token"]}
            replay = client.post(
                "/birdesk/v1/auth/login",
                json={"challenge": challenge["challenge"], "code": codes[0]},
            )
            check("challenge replay denied", replay.status_code == 401)
            tech_password = secrets.token_urlsafe(32)
            created = client.post(
                "/birdesk/v1/users",
                headers=csrf,
                json={
                    "name": "qa-technician",
                    "email": "tech@example.invalid",
                    "password": tech_password,
                    "is_admin": False,
                },
            )
            check(
                "administrator creates native technician account",
                created.status_code == 200,
            )
            accounts = client.get("/birdesk/v1/users").json()["items"]
            tech = next(x for x in accounts if x["name"] == "qa-technician")
            check(
                "account list returns real native GUID",
                str(uuid.UUID(tech["id"])) == tech["id"],
            )
            nonadmin = httpx.Client(base_url=origin, timeout=10, trust_env=False)
            tech_login = nonadmin.post(
                "/birdesk/v1/auth/login",
                json={"username": "qa-technician", "password": tech_password},
            )
            check(
                "new technician can log into management",
                tech_login.status_code == 200
                and not tech_login.json()["user"]["is_admin"],
            )
            check(
                "new technician starts in enrollment-only mode",
                tech_login.json().get("mfa_enrollment_required") is True,
            )
            tech_csrf = {"X-CSRF-Token": tech_login.json()["csrf_token"]}
            tech_enroll = nonadmin.post(
                "/birdesk/v1/mfa/enroll/start", headers=tech_csrf, json={}
            ).json()
            tech_confirm = nonadmin.post(
                "/birdesk/v1/mfa/enroll/confirm",
                headers=tech_csrf,
                json={"code": otp(tech_enroll["secret"])},
            )
            check("technician can enroll own MFA", tech_confirm.status_code == 200)
            tech_codes = tech_confirm.json()["recovery_codes"]
            tech_challenge = nonadmin.post(
                "/birdesk/v1/auth/login",
                json={"username": "qa-technician", "password": tech_password},
            ).json()
            check(
                "technician completes MFA",
                nonadmin.post(
                    "/birdesk/v1/auth/login",
                    json={
                        "challenge": tech_challenge["challenge"],
                        "code": tech_codes[0],
                    },
                ).status_code
                == 200,
            )
            check(
                "technician cannot list administrative accounts after MFA",
                nonadmin.get("/birdesk/v1/users").status_code == 403,
            )
            check(
                "legacy configuration bypass is blocked",
                client.get("/api/settings/config").status_code == 403,
            )
            check(
                "legacy software publication bypass is blocked",
                client.get("/api/software").status_code == 403,
            )
            check(
                "administrator cannot disable own account",
                client.patch(
                    "/birdesk/v1/users/" + actor, headers=csrf, json={"status": 0}
                ).status_code
                == 400,
            )
            changed = client.patch(
                "/birdesk/v1/users/" + tech["id"], headers=csrf, json={"status": 0}
            )
            check(
                "administrator disables technician with partial update",
                changed.status_code == 200,
            )
            preserved = next(
                x
                for x in client.get("/birdesk/v1/users").json()["items"]
                if x["id"] == tech["id"]
            )
            check(
                "partial account update preserves name and email",
                preserved["name"] == "qa-technician"
                and preserved["email"] == "tech@example.invalid",
            )
            check(
                "disable revokes an existing browser session",
                nonadmin.get("/smartassist/api/stats").status_code == 401,
            )
            check(
                "disabled technician cannot log in again",
                nonadmin.post(
                    "/birdesk/v1/auth/login",
                    json={"username": "qa-technician", "password": tech_password},
                ).status_code
                == 401,
            )
            nonadmin.close()
            d = httpx.Client(base_url=origin, timeout=10, trust_env=False)
            dc = d.post(
                "/api/login",
                json={
                    "username": "qa-owner",
                    "password": password,
                    "id": "910123456",
                    "uuid": "qa-native",
                    "type": "account",
                },
            ).json()
            check(
                "native login receives MFA contract",
                dc.get("type") == "email_check" and dc.get("tfa_type") == "tfa_check",
            )
            dr = d.post(
                "/api/login",
                json={
                    "username": "qa-owner",
                    "id": "910123456",
                    "type": "email_code",
                    "secret": dc["secret"],
                    "verificationCode": codes[1],
                },
            ).json()
            token = dr.get("access_token")
            check("native MFA yields broker registered token", bool(token))
            auth = {"Authorization": "Bearer " + token}
            check(
                "native SSO exchanges header for cookie",
                d.get("/birdesk/v1/auth/native-session", headers=auth).status_code
                == 303,
            )
            check(
                "native SSO cookie accesses management",
                d.get("/smartassist/api/stats").status_code == 200,
            )
            raw = httpx.post(
                "http://127.0.0.1:28114/api/login",
                json={
                    "username": "qa-owner",
                    "password": password,
                    "id": "",
                    "uuid": "",
                    "type": "account",
                },
                trust_env=False,
            ).json()["access_token"]
            check(
                "direct native token cannot bypass MFA broker",
                d.post(
                    "/birdesk/v1/internal/authorize",
                    headers={
                        "Authorization": "Bearer " + raw,
                        "X-Birdesk-Bridge-Key": bridge,
                    },
                    json={"device_id": "900123456"},
                ).status_code
                == 401,
            )
            # Native registration fixture: cryptographic key as stored by rendezvous DB.
            sk = Ed25519PrivateKey.generate()
            pk = sk.public_key().public_bytes(
                serialization.Encoding.Raw, serialization.PublicFormat.Raw
            )
            device_uuid = uuid.uuid4().bytes
            db = sqlite3.connect(data / "db_v2.sqlite3")
            db.execute(
                "INSERT INTO peer(guid,id,uuid,pk,info) VALUES(?,?,?,?,?)",
                (
                    uuid.uuid4().bytes,
                    "900123456",
                    device_uuid,
                    pk,
                    json.dumps(
                        {
                            "os": "Windows",
                            "hostname": "QA-WORKSTATION",
                            "ip": "127.0.0.1",
                        }
                    ),
                ),
            )
            db.commit()
            db.close()
            spec = importlib.util.spec_from_file_location(
                "wire_helpers", ROOT / "clients/policy/native_transport_smoke.py"
            )
            wire = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(wire)
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                udp.settimeout(4)
                attempted = wire.field(
                    15,
                    wire.field(1, "900123456")
                    + wire.field(2, device_uuid)
                    + wire.field(3, secrets.token_bytes(32)),
                )
                udp.sendto(attempted, ("127.0.0.1", 28116))
                reply = wire.parse(wire.parse(udp.recv(4096))[16])
                check(
                    "native UDP rejects key replacement even from same NAT and UUID",
                    reply.get(1) == 2,
                )
            db = sqlite3.connect(data / "db_v2.sqlite3")
            check(
                "native registered key remains pinned",
                db.execute("SELECT pk FROM peer WHERE id=?", ("900123456",)).fetchone()[
                    0
                ]
                == pk,
            )
            db.close()
            session = client.post(
                "/birdesk/v2/sessions",
                headers=csrf,
                json={
                    "device_id": "900123456",
                    "note": "QA synthetic connection",
                    "customer_id": None,
                },
            )
            check("ad-hoc session intent without customer", session.status_code == 201)
            sid = session.json()["id"]
            check(
                "intent is not falsely marked active",
                session.json()["state"] == "requested",
            )
            gate = d.post(
                "/birdesk/v1/internal/authorize",
                headers=auth | {"X-Birdesk-Bridge-Key": bridge},
                json={"device_id": "900123456"},
            )
            check(
                "MFA technician may authorize ad-hoc target",
                gate.status_code == 200 and gate.json()["allowed"],
            )
            native_sid = str(uuid.uuid4())
            t = int(time.time())

            def event(kind, stamp, private=sk):
                e = {
                    "device_id": "900123456",
                    "event_id": str(uuid.uuid4()),
                    "session_id": native_sid,
                    "event_type": kind,
                    "timestamp": stamp,
                    "technician_id": "910123456",
                    "connection_id": "42",
                }
                canon = "birdesk-event-v1\n" + "\n".join(
                    str(e[x])
                    for x in (
                        "device_id",
                        "event_id",
                        "session_id",
                        "event_type",
                        "timestamp",
                        "technician_id",
                        "connection_id",
                    )
                )
                e["signature"] = base64.b64encode(private.sign(canon.encode())).decode()
                return e

            check(
                "forged device signature denied",
                d.post(
                    "/birdesk/v2/device-events",
                    json=event("session_started", t, Ed25519PrivateKey.generate()),
                ).status_code
                == 401,
            )
            invalid = event("session_started", t, Ed25519PrivateKey.generate())
            check(
                "invalid signatures cannot exhaust legitimate heartbeat quota",
                all(
                    d.post("/birdesk/v2/device-events", json=invalid).status_code == 401
                    for _ in range(181)
                ),
            )
            start = event("session_started", t)
            r = d.post("/birdesk/v2/device-events", json=start)
            check(
                "signed receiver start correlates authorized technician",
                r.status_code == 200 and r.json()["attributed"],
            )
            check(
                "event replay is idempotent",
                d.post("/birdesk/v2/device-events", json=start).json().get("duplicate")
                is True,
            )
            check(
                "signed heartbeat accepted",
                d.post(
                    "/birdesk/v2/device-events", json=event("session_heartbeat", t + 30)
                ).status_code
                == 200,
            )
            check(
                "signed receiver end accepted",
                d.post(
                    "/birdesk/v2/device-events", json=event("session_ended", t + 60)
                ).status_code
                == 200,
            )
            finished = client.get("/birdesk/v2/sessions/" + sid).json()
            check(
                "elapsed time derives from signed events",
                finished["state"] == "closed" and finished["actual_seconds"] == 60,
            )
            check(
                "unassociated session is not billable automatically",
                not finished.get("billing_confirmed_at"),
            )
            check(
                "registered device arrives in inventory",
                any(
                    x["id"] == "900123456"
                    for x in client.get("/birdesk/v2/devices").json()
                ),
            )
            support = {
                "name": "Cliente QA",
                "email": "qa@example.invalid",
                "phone": "0000000000",
                "subject": "Verifica supporto",
                "description": "Richiesta sintetica per verifica del prodotto",
                "consent": True,
                "website": "",
            }
            request_id = str(uuid.uuid4())
            ticket = client.post(
                "/birdesk/v1/support-request",
                headers={"Idempotency-Key": request_id},
                json=support,
            )
            check("public support request persisted", ticket.status_code == 200)
            repeated = client.post(
                "/birdesk/v1/support-request",
                headers={"Idempotency-Key": request_id},
                json=support,
            )
            check(
                "lost-response support retry is idempotent",
                repeated.status_code == 200 and repeated.json() == ticket.json(),
            )
            changed_support = dict(support, subject="Different request")
            check(
                "idempotency key cannot be reused for another request",
                client.post(
                    "/birdesk/v1/support-request",
                    headers={"Idempotency-Key": request_id},
                    json=changed_support,
                ).status_code
                == 409,
            )
            tracking = ticket.json()["tracking_token"]
            view = d.post("/birdesk/v1/track", json={"token": tracking})
            check(
                "public tracking hides contact information",
                view.status_code == 200 and "email" not in view.json(),
            )
            check(
                "staff can see support inbox",
                client.get("/birdesk/v1/tickets").json()["total"] == 1,
            )
            page = client.get(
                "/birdesk/v1/tickets", params={"limit": 1, "offset": 1}
            ).json()
            check(
                "pagination retains total when page is empty",
                page["total"] == 1 and page["items"] == [] and not page["has_more"],
            )
            check(
                "public comment persists",
                d.post(
                    "/birdesk/v1/track/comments",
                    json={"token": tracking, "body": "Messaggio sintetico"},
                ).status_code
                == 200,
            )
            check(
                "unsigned releases never downloadable",
                client.get("/birdesk/v1/releases").json()["items"] == [],
            )
            # Tiny non-executable fixtures exercise signed metadata and byte integrity;
            # code_signed is only a fixture claim, not an Authenticode validation.
            releases = data / "releases"
            releases.mkdir(exist_ok=True)
            items = []
            for edition in ("lite", "technician"):
                blob = ("BIRDESK TEST FIXTURE ONLY " + edition).encode()
                file = f"birdesk-{edition}-qa.bin"
                (releases / file).write_bytes(blob)
                items.append(
                    {
                        "id": "qa-" + edition,
                        "file": file,
                        "edition": edition,
                        "code_signed": True,
                        "version": "0.0.0-test",
                        "platform": "windows",
                        "architecture": "x64",
                        "published_at": "2026-01-01T00:00:00Z",
                        "size_bytes": len(blob),
                        "sha256": hashlib.sha256(blob).hexdigest(),
                    }
                )
            payload = {"schema": 1, "releases": items}
            signature = base64.b64encode(
                publisher.sign(
                    json.dumps(
                        payload,
                        sort_keys=True,
                        separators=(",", ":"),
                        ensure_ascii=False,
                    ).encode()
                )
            ).decode()
            manifest = {"payload": payload, "signature": signature}
            (releases / "manifest.json").write_text(json.dumps(manifest))
            anonymous = httpx.Client(base_url=origin, timeout=10, trust_env=False)
            check(
                "public catalogue exposes only verified Lite edition",
                [v["id"] for v in anonymous.get("/birdesk/v1/releases").json()["items"]]
                == ["qa-lite"],
            )
            check(
                "private catalogue includes both client editions",
                len(client.get("/birdesk/v1/releases/all").json()["items"]) == 2,
            )
            check(
                "public Lite download streams exact verified bytes",
                anonymous.get("/birdesk/v1/downloads/qa-lite").content
                == (releases / items[0]["file"]).read_bytes(),
            )
            check(
                "anonymous Technician download is denied",
                anonymous.get("/birdesk/v1/downloads/qa-technician").status_code == 401,
            )
            check(
                "authenticated Technician download succeeds",
                client.get("/birdesk/v1/downloads/qa-technician").content
                == (releases / items[1]["file"]).read_bytes(),
            )
            check(
                "unknown download identifier returns 404",
                anonymous.get("/birdesk/v1/downloads/does-not-exist").status_code
                == 404,
            )
            original = (releases / items[0]["file"]).read_bytes()
            (releases / items[0]["file"]).write_bytes(
                bytes([original[0] ^ 1]) + original[1:]
            )
            check(
                "tampered release is hidden from catalogue",
                anonymous.get("/birdesk/v1/releases").json()["items"] == [],
            )
            check(
                "tampered release cannot be downloaded",
                anonymous.get("/birdesk/v1/downloads/qa-lite").status_code == 400,
            )
            (releases / "manifest.json").write_text(
                json.dumps(
                    {
                        "payload": payload,
                        "signature": base64.b64encode(bytes(64)).decode(),
                    }
                )
            )
            check(
                "forged release manifest is rejected",
                client.get("/birdesk/v1/releases/all").json()["items"] == [],
            )
            anonymous.close()
            check(
                "source paths cannot be fetched",
                client.get("/smartassist/../../infra/control/src/lib.rs").status_code
                == 404,
            )
            check(
                "CSP blocks remote scripts",
                "script-src 'self'"
                in client.get("/smartassist/").headers.get(
                    "content-security-policy", ""
                ),
            )
            for asset in (
                "package.json",
                "node_modules/playwright/package.json",
                "tests/workspace.test.cjs",
            ):
                check(
                    "build-only asset blocked: " + asset,
                    client.get("/smartassist/" + asset).status_code == 404,
                )
            asset = client.get("/smartassist/theme.js")
            etag = asset.headers.get("etag")
            check(
                "runtime asset supports conditional cache",
                bool(etag)
                and client.get(
                    "/smartassist/theme.js", headers={"If-None-Match": etag}
                ).status_code
                == 304,
            )
            another = httpx.Client(base_url=origin, timeout=10, trust_env=False)
            another_challenge = another.post(
                "/birdesk/v1/auth/login",
                json={"username": "qa-owner", "password": password},
            ).json()
            check(
                "parallel browser login completes MFA",
                another.post(
                    "/birdesk/v1/auth/login",
                    json={
                        "challenge": another_challenge["challenge"],
                        "code": codes[2],
                    },
                ).status_code
                == 200,
            )
            new_password = secrets.token_urlsafe(32)
            rotated = client.post(
                "/birdesk/v1/auth/password",
                headers=csrf,
                json={"current_password": password, "new_password": new_password},
            )
            check(
                "self-service password change succeeds",
                rotated.status_code == 200
                and rotated.json().get("reauthenticate") is True,
            )
            check(
                "password change revokes another browser session",
                another.get("/birdesk/v1/auth/me").status_code == 401,
            )
            check(
                "password change revokes native bearer session",
                d.post(
                    "/birdesk/v1/internal/authorize",
                    headers=auth | {"X-Birdesk-Bridge-Key": bridge},
                    json={"device_id": "900123456"},
                ).status_code
                == 401,
            )
            check(
                "old password no longer authenticates",
                another.post(
                    "/birdesk/v1/auth/login",
                    json={"username": "qa-owner", "password": password},
                ).status_code
                == 401,
            )
            check(
                "new password still requires MFA",
                another.post(
                    "/birdesk/v1/auth/login",
                    json={"username": "qa-owner", "password": new_password},
                )
                .json()
                .get("mfa_required")
                is True,
            )
            another.close()
            client.close()
            d.close()
            p.terminate()
            check(
                "SIGTERM shuts down the monolith without forced kill",
                p.wait(timeout=8) == 0,
            )
            relay_env = env | {
                "BIRDESK_DATA_DIR": str(data / "relay-only"),
                "BIRDESK_ENV": "relay-only",
            }
            relay = subprocess.Popen(
                [str(binary), "relay"], env=relay_env, stdout=log, stderr=log
            )
            try:
                # Reuse the now-released native ports to verify clean teardown
                # as well as startup of the separate relay-only profile.
                listening = False
                for _ in range(120):
                    if relay.poll() is not None:
                        raise RuntimeError("Relay-only exited before startup")
                    try:
                        for port in (28116, 28117):
                            with socket.create_connection(
                                ("127.0.0.1", port), timeout=0.15
                            ):
                                pass
                        listening = True
                        break
                    except OSError:
                        time.sleep(0.15)
                check("relay-only native listeners start", listening)
                relay.terminate()
                check(
                    "SIGTERM shuts down relay-only without forced kill",
                    relay.wait(timeout=8) == 0,
                )
            finally:
                if relay.poll() is None:
                    relay.terminate()
                    try:
                        relay.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        relay.kill()
                        relay.wait()
            report = {
                "passed": True,
                "checks": len(checks),
                "details": checks,
                "synthetic_data_only": True,
                "remote_transport_exercised": False,
                "native_identity_actual": True,
                "relay_only_lifecycle_exercised": True,
                "release_fixtures": "tiny non-executable synthetic files; verifies manifest signatures and byte integrity, not Authenticode",
                "native_device_events": "synthetic signed Ed25519 fixture; not a Windows desktop session",
                "binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(json.dumps(report, indent=2) + "\n")
            print(
                json.dumps(
                    {"passed": True, "checks": len(checks), "report": str(output)}
                )
            )
        finally:
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait()
            log.close()


if __name__ == "__main__":
    main()
