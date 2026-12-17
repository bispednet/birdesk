#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Real HTTP tests against PHP; synthetic artifacts, no real Authenticode claims."""
from __future__ import annotations

import hashlib
import http.client
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.parse


MODULE = Path(__file__).resolve().parents[1]
PHP = os.environ.get("PHP_BINARY") or shutil.which("php")


@unittest.skipUnless(PHP, "PHP 8.2+ with sodium is required")
class DownloadHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.temp = tempfile.TemporaryDirectory(prefix="bisped-php-http-")
        cls.root = Path(cls.temp.name)
        cls.private = cls.root / "private"
        result = subprocess.run(
            [PHP, str(MODULE / "tests/generate_fixture.php"), str(cls.private)],
            text=True, capture_output=True, check=True,
        )
        cls.fixture = json.loads(result.stdout)
        cls.original_manifest = (cls.private / "catalog/manifest.json").read_bytes()
        cls.binary = (cls.private / "catalog/client.exe").read_bytes()
        cls.config = (cls.private / "config.php").read_bytes()
        # Exercise the actual shared-hosting layout: only public files under Assistenza.
        cls.webroot = cls.root / "site"
        shutil.copytree(MODULE / "public", cls.webroot / "Assistenza")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        env = os.environ.copy()
        env.update(BISPED_DOWNLOADS_CONFIG=str(cls.private / "config.php"), BISPED_DOWNLOADS_APP=str(MODULE))
        cls.log = (cls.root / "php-server.log").open("w+")
        cls.server = subprocess.Popen(
            [PHP, "-S", f"127.0.0.1:{cls.port}", "-t", str(cls.webroot)],
            env=env, stdout=cls.log, stderr=cls.log,
        )
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if cls.server.poll() is not None:
                cls.log.seek(0)
                raise RuntimeError("PHP server exited: " + cls.log.read())
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=.2):
                    return
            except OSError:
                time.sleep(.05)
        raise RuntimeError("PHP server did not start")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.terminate()
        try:
            cls.server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            cls.server.kill()
            cls.server.wait()
        cls.log.close()
        cls.temp.cleanup()

    def setUp(self) -> None:
        (self.private / "catalog/github-mirror.json").unlink(missing_ok=True)
        (self.private / "catalog/manifest.json").write_bytes(self.original_manifest)
        (self.private / "catalog/client.exe").write_bytes(self.binary)
        (self.private / "config.php").write_bytes(self.config)

    def request(
        self,
        path: str = "index.php",
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: bytes | None = None,
    ) -> tuple:
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, "/Assistenza/" + path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_illustrated_manual_matches_static_html(self) -> None:
        for folder, lang in (("manuale", "it"), ("manual", "en")):
            status, _, page = self.request(folder + "/")
            self.assertEqual(status, 200)
            self.assertEqual(page, (MODULE / "public" / folder / "index.html").read_bytes())
            self.assertIn(f'<html lang="{lang}">'.encode(), page)
            for topic in ("team", "lab-status", "cash-payment", "rd-lite", "rd-link", "backups"):
                self.assertIn(f'<article id="{topic}"'.encode(), page)
                self.assertIn(f'/{topic}-{lang}.webp'.encode(), page)
            self.assertEqual(page.count(b"<article "), page.count(b"<figure>"))

    def test_italian_manual_download(self) -> None:
        pdf = "manuale/SmartAssist-Birdesk-RC28.pdf?v=cabaee3f48"
        for home, folder in (("?lang=it", "manuale"), ("?lang=en", "manual")):
            self.assertIn(f'href="{pdf}" type="application/pdf" download'.encode(), self.request(home)[2])
            self.assertIn(f'href="../{pdf}" type="application/pdf" download'.encode(), self.request(folder + "/")[2])
        status, headers, body = self.request(pdf)
        self.assertEqual(status, 200)
        self.assertIn("application/pdf", headers["Content-Type"])
        self.assertEqual(pdf.split("?v=")[1], hashlib.sha256(body).hexdigest()[:10])
        self.assertTrue(body.startswith(b"%PDF-") and body.rstrip().endswith(b"%%EOF"))

    def test_listing_italian_and_english_local_only(self) -> None:
        status, headers, body = self.request()
        self.assertEqual(status, 200)
        text = body.decode()
        self.assertIn('<html lang="it">', text)
        self.assertIn("Scarica Birdesk Lite", text)
        self.assertEqual(text.count("P. IVA IT01560250498"), 1)
        self.assertIn("https://github.com/bispednet/birdesk", text)
        self.assertIn("https://bisped.net/", text)
        self.assertNotIn("20.000", text)
        self.assertIn('id="come-funziona"', text)
        self.assertIn('id="downloads"', text)
        self.assertIn('id="prodotto"', text)
        self.assertIn('solo al tecnico che hai contattato', text)
        self.assertIn('href="manuale/#rd-lite"', text)
        self.assertIn('href="manuale/">Manuale</a>', text)
        self.assertIn("birdesk-wordmark.svg", text)
        self.assertIn("birdesk-wordmark-dark.svg", text)
        self.assertIn("theme-btn theme-to-dark", text)
        self.assertIn("theme-btn theme-to-light", text)
        self.assertIn('property="og:image"', text)
        self.assertIn('rel="canonical"', text)
        self.assertIn('hreflang="en"', text)
        self.assertNotIn("SignPath", text)
        self.assertIn('data-signature="signed"', text)
        self.assertIn("privacy.php", text)
        self.assertIn("cookie-policy.php", text)
        self.assertIn("terms.php", text)
        self.assertNotIn("cookie-banner", text)
        self.assertNotIn("download-alternative", text)
        self.assertNotIn("Set-Cookie", headers)
        self.assertIn("no-transform", headers["Cache-Control"])
        self.assertIn(hashlib.sha256(self.binary).hexdigest(), text)
        self.assertNotIn(self.fixture["source_id"], text)
        self.assertNotIn("Scarica i sorgenti", text)
        self.assertNotIn("<script", text.lower())
        self.assertIn("no-store", headers["Cache-Control"])
        self.assertEqual(headers["Referrer-Policy"], "no-referrer")
        self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
        self.assertNotIn(str(self.private), text)
        _, _, english = self.request("index.php?lang=en")
        self.assertIn(b'<html lang="en">', english)
        self.assertIn(b"Download Birdesk Lite", english)
        self.assertIn(b'href="manual/#rd-lite"', english)
        self.assertIn(b'href="manual/">Manual</a>', english)
        self.assertEqual(english.count(b"VAT ID IT01560250498"), 1)
        self.assertIn(b"only with the technician you contacted", english)
        _, _, css_body = self.request("assets/styles.css")
        self.assertIn(b"prefers-color-scheme:dark", css_body)
        _, _, dark_svg = self.request("assets/birdesk-wordmark-dark.svg")
        self.assertIn(b"#F3F4F6", dark_svg)

    def test_get_and_head_use_verified_exact_bytes(self) -> None:
        url = "download.php?id=" + self.fixture["release_id"]
        status, headers, body = self.request(url)
        self.assertEqual((status, body), (200, self.binary))
        self.assertEqual(headers["Content-Disposition"], 'attachment; filename="client.exe"')
        self.assertEqual(headers["Content-Length"], str(len(self.binary)))
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Accept-Ranges"], "none")
        status, head_headers, body = self.request(url, "HEAD")
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(head_headers["Content-Length"], str(len(self.binary)))

    def test_all_three_products_with_same_architecture_have_downloads(self) -> None:
        status, _, body = self.request()
        self.assertEqual(status, 200)
        for key in ("release_id", "technician_id", "store_id"):
            self.assertIn(("download.php?id=" + self.fixture[key]).encode(), body)
            status, _, downloaded = self.request("download.php?id=" + self.fixture[key])
            self.assertEqual((status, downloaded), (200, self.binary))
        self.assertEqual(body.count(b'>Scarica</a>'), 3)
        self.assertEqual(body.count(b'<details class="details">'), 3)
        self.assertLess(body.index(b'itemprop="name">Birdesk Lite'), body.index(b'itemprop="name">Birdesk Technician'))
        self.assertLess(body.index(b'itemprop="name">Birdesk Technician'), body.index(b'itemprop="name">SmartAssist'))
        self.assertIn(b"Anteprima", body)
        self.assertIn(b"Include Birdesk Technician", body)
        self.assertNotIn(b"scarica anche Birdesk Technician", body)
        self.assertEqual(body.count(b'data-signature="unsigned"'), 1)
        self.assertEqual(body.count(b'data-signature="signed"'), 2)
        self.assertIn(b"Eseguibile senza firma digitale", body)
        self.assertNotIn(b"Nessun dato cliente incluso", body)
        _, _, english = self.request("index.php?lang=en")
        self.assertEqual(english.count(b'>Download</a>'), 3)
        self.assertIn(b"Includes Birdesk Technician", english)
        self.assertNotIn(b"download Birdesk Technician separately", english)
        self.assertNotIn(b"20,000", english)
        self.assertIn(b"Preview", english)
        self.assertIn(b"Unsigned executable", english)
        self.assertIn(b"Digitally signed for Windows", english)
        self.assertNotIn(b"SignPath", english)
        self.assertNotIn(b"No customer data included", english)

    def test_corresponding_source_download_is_disabled(self) -> None:
        status, _, _ = self.request("download.php?id=" + self.fixture["source_id"])
        self.assertEqual(status, 404)

    def test_verified_mirror_is_optional_for_updates_and_retains_local_alternative(self) -> None:
        document = json.loads(self.original_manifest)
        releases = document["payload"]["releases"]
        lite = next(r for r in releases if r["edition"] == "lite")
        lite.update(channel="preview", version="2.0.0-rc.22")
        self.replace_fixture(document)
        marker = self.private / "catalog/github-mirror.json"
        marker.write_text("{")
        self.assertNotIn(b"/releases/download/", self.request()[2])
        self.assertNotIn(b'github_url', self.request("api/latest.php")[2])
        fingerprints = [
            hashlib.sha256(json.dumps(r, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            for r in releases
        ]
        marker.write_text(json.dumps({"schema": 1, "verified": fingerprints, "expires": int(time.time()) - 1}))
        self.assertNotIn(b"/releases/download/", self.request()[2])
        self.assertNotIn(b'github_url', self.request("api/latest.php?channel=signed")[2])
        marker.write_text(json.dumps({"schema": 1, "verified": fingerprints, "expires": int(time.time()) + 600}))
        url = b"https://github.com/bispednet/birdesk/releases/download/v2.0.0-rc.22/client.exe"
        status, headers, body = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(body.count(url), 2)  # hero + card
        self.assertEqual(body.count(b'>Mirror</a>'), 2)
        self.assertEqual(body.count(b'>Scarica</a>'), 3)
        self.assertIn(b'aria-label="Mirror \xc2\xb7 Birdesk Lite x64 2.0.0-rc.22"', body)
        self.assertNotIn(b"Scarica da GitHub", body)
        self.assertNotIn(b"Scarica dal server", body)
        self.assertIn(b"Anteprima", body)
        self.assertNotIn(b"/releases/download/v1.0.0/store.exe", body)  # unsigned preview
        english = self.request("index.php?lang=en")[2]
        self.assertEqual(english.count(b'>Mirror</a>'), 2)
        self.assertEqual(english.count(b'>Download</a>'), 3)
        self.assertNotIn(b"Download from", english)
        self.assertIn((lite["id"] + "&amp;lang=en").encode(), english)
        self.assertEqual(headers["Referrer-Policy"], "no-referrer")
        self.assertNotIn("Cloudflare-CDN-Cache-Control", headers)
        local = "download.php?id=" + lite["id"]
        self.assertIn(local.encode(), body)
        status, headers, downloaded = self.request(local)
        self.assertEqual((status, downloaded), (200, self.binary))
        self.assertNotIn("Location", headers)
        item = json.loads(self.request("api/latest.php?channel=signed")[2])["editions"]["lite"]
        self.assertEqual(item["download_url"], "../" + local)
        self.assertEqual(item["sha256"], lite["sha256"])
        self.assertEqual(item["github_url"], url.decode())
        editions = json.loads(self.request("api/latest.php")[2])["editions"]
        self.assertEqual(editions["lite"]["github_url"], url.decode())
        self.assertNotIn("github_url", editions["store"])
        self.assertNotIn(url, self.request("api/latest.php?channel=stable")[2])
        lite["version"] = "2.0.0-rc.23"
        self.replace_fixture(document)
        self.assertNotIn(b"/releases/download/v2.0.0-", self.request()[2])
        self.assertNotIn("github_url", json.loads(self.request("api/latest.php?channel=signed")[2])["editions"]["lite"])

    def test_edge_caching_is_explicit_and_limited_to_verified_downloads(self) -> None:
        url = "download.php?id=" + self.fixture["release_id"]
        edge = "Cloudflare-CDN-Cache-Control"
        self.assertNotIn(edge, self.request(url)[1])
        config = self.config.replace(b"return array (", b"return array ('cloudflare_cache' => true,")
        (self.private / "config.php").write_bytes(config)
        for variant in (url, url + "&lang=it", url + "&lang=en"):
            status, headers, body = self.request(variant)
            self.assertEqual((status, body), (200, self.binary))
            self.assertEqual(headers[edge], "public, max-age=86400")
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertIn(hashlib.sha256(self.binary).hexdigest(), headers["ETag"])
            self.assertNotIn("Set-Cookie", headers)
        for other in ("index.php", "api/latest.php", "download.php?id=missing",
                      "download.php?id=" + self.fixture["store_id"], url + "&id=missing",
                      url + "&foo=bar", url + "&lang=other"):
            self.assertNotIn(edge, self.request(other)[1], other)
        (self.private / "catalog/client.exe").write_bytes(b"!" * len(self.binary))
        status, headers, _ = self.request(url)
        self.assertEqual(status, 503)
        self.assertNotIn(edge, headers)

    def test_corrupted_artifact_fails_before_any_file_byte(self) -> None:
        (self.private / "catalog/client.exe").write_bytes(b"!" * len(self.binary))
        status, headers, body = self.request("download.php?id=" + self.fixture["release_id"])
        self.assertEqual(status, 503)
        self.assertNotIn("Content-Disposition", headers)
        self.assertNotIn(b"!!!!", body)
        self.assertNotIn(str(self.private).encode(), body)

    def test_signature_tampering_disables_list_and_download(self) -> None:
        document = json.loads(self.original_manifest)
        document["payload"]["releases"][0]["version"] = "9.9.9"
        (self.private / "catalog/manifest.json").write_text(json.dumps(document))
        self.assertEqual(self.request()[0], 503)
        self.assertEqual(self.request("download.php?id=" + self.fixture["release_id"])[0], 503)

    def test_path_and_unknown_private_identifiers_return_404(self) -> None:
        for value in ("../config.php", "/etc/passwd", "private-technician", "client.exe", "<script>"):
            status, _, _ = self.request("download.php?id=" + urllib.parse.quote(value))
            self.assertEqual(status, 404, value)
        self.assertEqual(self.request("download.php?id[]=anything")[0], 404)

    def test_post_rejected_and_head_error_empty(self) -> None:
        for path in ("index.php", "download.php?id=" + self.fixture["release_id"]):
            status, headers, _ = self.request(path, "POST")
            self.assertEqual(status, 405)
            self.assertEqual(headers["Allow"], "GET, HEAD")
        status, _, body = self.request("download.php?id=missing", "HEAD")
        self.assertEqual((status, body), (404, b""))

    def test_storage_under_document_root_is_rejected(self) -> None:
        (self.private / "config.php").write_text(
            "<?php return ['storage_dir'=>" + json.dumps(str(self.webroot))
            + ",'public_key'=>" + json.dumps(self.fixture["public_key"]) + "];"
        )
        status, _, body = self.request()
        self.assertEqual(status, 503)
        self.assertNotIn(str(self.webroot).encode(), body)

    def replace_fixture(self, document: dict) -> None:
        # Sign using the test-only seed, then atomically replace the catalog.
        changed = self.private / "changed.json"
        changed.write_text(json.dumps(document["payload"], ensure_ascii=False))
        code = (
            "require $argv[1]; $p=json_decode(file_get_contents($argv[2])); "
            "$seed=base64_decode(trim(file_get_contents($argv[3]))); "
            "$pair=sodium_crypto_sign_seed_keypair($seed); "
            "echo \\Bisped\\Downloads\\Envelope::sign($p,sodium_crypto_sign_secretkey($pair));"
        )
        result = subprocess.run(
            [PHP, "-r", code, str(MODULE / "src/Catalog.php"), str(changed), str(self.private / "key")],
            capture_output=True, check=True,
        )
        staged = self.private / "catalog/new-manifest.json"
        staged.write_bytes(result.stdout)
        staged.replace(self.private / "catalog/manifest.json")

    def test_update_channels_filter_before_selecting_latest_per_edition(self) -> None:
        def editions(query: str) -> dict:
            status, _, body = self.request("api/latest.php" + query)
            self.assertEqual(status, 200)
            return json.loads(body)["editions"]

        self.assertNotIn("store", editions("?channel=signed"))
        self.assertEqual(editions("?channel=stable")["lite"]["channel"], "stable")
        for invalid in ("preview", "unknown", "", "stable&channel[]=signed"):
            self.assertEqual(self.request("api/latest.php?channel=" + invalid)[0], 400)
        document = json.loads(self.original_manifest)
        releases = document["payload"]["releases"]
        store = next(row for row in releases if row["edition"] == "store")
        for day, version, track, arch in (
            (3, "2.0.0", "stable", "x86_64"),
            (4, "2.1.0-rc.2", "preview", "x86_64"),
            (5, "2.2.0", "stable", "aarch64"),
        ):
            name = f"setup-{day}.exe"
            (self.private / "catalog" / name).write_bytes(self.binary)
            releases.append(dict(store, id=f"store-{day}", file=name, version=version,
                                 architecture=arch, code_signed=True, channel=track,
                                 published_at=f"2025-01-0{day}T08:00:00Z"))
        store["published_at"] = "2025-01-06T08:00:00Z"
        self.replace_fixture(document)
        self.assertFalse(editions("")["store"]["code_signed"])
        self.assertEqual(editions("?channel=stable")["store"]["version"], "2.0.0")
        preview = editions("?channel=signed")["store"]
        self.assertEqual(preview["version"], "2.1.0-rc.2")
        self.assertEqual(preview["download_url"], "../download.php?id=store-4")
        self.assertEqual(preview["sha256"], hashlib.sha256(self.binary).hexdigest())

    def test_manifest_refresh_is_visible_without_restarting_php(self) -> None:
        document = json.loads(self.original_manifest)
        document["payload"]["releases"][0]["version"] = "1.1.0"
        self.replace_fixture(document)
        status, _, body = self.request()
        self.assertEqual(status, 200)
        self.assertIn(b"1.1.0", body)

    def test_legal_pages_technical_cookies_and_seo_files(self) -> None:
        # Old links should no longer set an acknowledgement cookie.
        status, headers, body = self.request("index.php?consent=accept")
        self.assertEqual(status, 200)
        self.assertNotIn("Set-Cookie", headers)
        self.assertNotIn(b"cookie-banner", body)

        # Icon-only Sun/Moon toggle sets birdesk_theme cookie and emits data-theme attribute.
        theme_status, theme_headers, _ = self.request("index.php?theme=dark")
        self.assertEqual(theme_status, 303)
        self.assertIn("birdesk_theme=dark", theme_headers.get("Set-Cookie", ""))
        dark_status, _, dark_body = self.request("index.php", headers={"Cookie": "birdesk_theme=dark"})
        self.assertEqual(dark_status, 200)
        self.assertIn(b'data-theme="dark"', dark_body)

        for page, it_marker, en_marker in (
            ("privacy.php", "Informativa sulla privacy", "Privacy notice"),
            ("cookie-policy.php", "Informativa sui cookie", "Cookie notice"),
            ("terms.php", "Termini d’uso e licenze", "Terms of use and licences"),
        ):
            status, headers, body = self.request(page)
            self.assertEqual(status, 200, page)
            text = body.decode()
            self.assertIn('<html lang="it">', text)
            self.assertIn(it_marker, text)
            self.assertIn("REA LI-138175", text)
            self.assertNotIn("Set-Cookie", headers)
            self.assertNotIn("cookie-banner", text)
            self.assertNotIn("data_included", text)
            self.assertNotIn("<script", text.lower())
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertEqual(headers["Referrer-Policy"], "no-referrer")
            self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
            status_en, _, en_body = self.request(page + "?lang=en")
            self.assertEqual(status_en, 200, page)
            self.assertIn(b'<html lang="en">', en_body)
            self.assertIn(en_marker.encode(), en_body)
            head_status, _, head_body = self.request(page, "HEAD")
            self.assertEqual((head_status, head_body), (200, b""))
            post_status, post_headers, _ = self.request(page, "POST")
            self.assertEqual(post_status, 405)
            self.assertEqual(post_headers["Allow"], "GET, HEAD")

        _, _, priv_body = self.request("privacy.php?lang=en")
        self.assertIn(b"SmartAssist checks for updates", priv_body)
        robots_status, _, robots_body = self.request("robots.txt")
        self.assertEqual(robots_status, 200)
        self.assertIn(b"Sitemap: https://rd.bisped.net/sitemap.xml", robots_body)
        sitemap_status, _, sitemap_body = self.request("sitemap.xml")
        self.assertEqual(sitemap_status, 200)
        for path in (b"https://rd.bisped.net/?lang=en", b"cookie-policy.php", b"terms.php"):
            self.assertIn(path, sitemap_body)

    def test_canonical_json_matches_existing_python_release_protocol(self) -> None:
        payload = {"schema": 1, "unicode": "caffè/\u2028\u2029", "array": [{"b": True, "a": None}], "zero": 0}
        encoded = json.dumps(payload, ensure_ascii=False)
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
        code = "require $argv[1]; echo \\Bisped\\Downloads\\Envelope::canonical(json_decode($argv[2]));"
        result = subprocess.run([PHP, "-r", code, str(MODULE / "src/Catalog.php"), encoded], capture_output=True, check=True)
        self.assertEqual(result.stdout, canonical)
        self.assertEqual(hashlib.sha256(result.stdout).digest(), hashlib.sha256(canonical).digest())

    def test_portal_preserves_registration_and_displays_form_errors(self) -> None:
        page = "login.php?mode=register&lang=en"
        status, _, body = self.request(page)
        self.assertEqual(status, 200)
        self.assertIn(b'login.php?mode=register&amp;lang=it', body)
        self.assertIn(b'login.php?mode=register&amp;theme=dark&amp;lang=en', body)
        status, headers, _ = self.request(page + "&theme=dark")
        self.assertEqual(status, 303)
        self.assertEqual(headers["Location"], page)
        for lang in ("it", "en"):
            status, _, body = self.request(
                "login.php?lang=" + lang, "POST",
                {"Content-Type": "application/x-www-form-urlencoded"}, b"email=&password=",
            )
            self.assertEqual(status, 200)
            self.assertIn(b'role="alert"', body)
            self.assertIn(b'autocomplete="current-password"', body)

    def test_latest_api_and_account_addressbook_lifecycle(self) -> None:
        # 1. api/latest.php returns verified catalog metadata per edition
        st, _, raw = self.request("api/latest.php")
        self.assertEqual(st, 200)
        latest = json.loads(raw.decode())
        self.assertTrue(latest["ok"])
        self.assertIn("lite", latest["editions"])
        self.assertIn("technician", latest["editions"])
        self.assertIn("store", latest["editions"])

        # 2. Topbar shows Accedi; account.php redirects unauthenticated users
        _, _, idx = self.request("index.php")
        self.assertIn(b"login.php?lang=it", idx)
        st_acc_anon, hdr_anon, _ = self.request("account.php")
        self.assertEqual(st_acc_anon, 303)
        self.assertIn("login.php", hdr_anon.get("Location", ""))

        st_login, hdr_login, login_body = self.request("login.php?lang=it")
        self.assertEqual(st_login, 200)
        self.assertNotIn(b"provider=google", login_body)  # disabled in the fixture
        self.assertIn(b'type="email"', login_body)
        self.assertNotIn(b"<script", login_body.lower())
        self.assertNotIn(b"style=", login_body.lower())

        # 3. API register -> Bearer auth -> update notifications -> sync Rubrica -> delete account
        reg_payload = json.dumps({
            "email": "rubrica@bisped.net",
            "password": "StrongPassword123!",
            "display_name": "Officina",
            "device_label": "PC Banco",
        }).encode()
        st_reg, _, reg_raw = self.request(
            "api/account.php?action=register",
            "POST",
            headers={"Content-Type": "application/json"},
            body=reg_payload,
        )
        self.assertEqual(st_reg, 201)
        reg = json.loads(reg_raw.decode())
        token = reg["token"]
        self.assertEqual(reg["user"]["email"], "rubrica@bisped.net")

        auth_headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        st_prof, _, prof_raw = self.request(
            "api/account.php?action=update_profile",
            "POST",
            headers=auth_headers,
            body=json.dumps({"display_name": "Officina Bisped", "email_notifications": True, "notify_login": False}).encode(),
        )
        self.assertEqual(st_prof, 200)
        self.assertFalse(json.loads(prof_raw.decode())["user"]["notify_login"])

        sync_payload = json.dumps({
            "groups": [{"id": "g-negozio", "name": "Negozio", "sort_order": 1, "updated_at": "2026-12-11T09:00:00Z"}],
            "contacts": [{"id": "c-cassa", "group_id": "g-negozio", "name": "PC-Cassa", "birdesk_id": "822014063", "password": "Fixed99!", "description": "Cassa 1", "updated_at": "2026-12-11T09:00:00Z"}],
        }).encode()
        st_sync, _, sync_raw = self.request("api/addressbook.php?action=sync", "POST", headers=auth_headers, body=sync_payload)
        self.assertEqual(st_sync, 200)
        synced = json.loads(sync_raw.decode())
        self.assertEqual(len(synced["groups"]), 1)
        self.assertEqual(synced["contacts"][0]["name"], "PC-Cassa")
        self.assertEqual(synced["contacts"][0]["password"], "Fixed99!")

        st_del, _, _ = self.request(
            "api/account.php?action=delete_account",
            "POST",
            headers=auth_headers,
            body=json.dumps({"confirm_email": "rubrica@bisped.net", "password": "StrongPassword123!"}).encode(),
        )
        self.assertEqual(st_del, 200)
        st_after, _, _ = self.request("api/account.php?action=me", "GET", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(st_after, 401)


if __name__ == "__main__":
    if not PHP:
        raise SystemExit("PHP 8.2+ with sodium is required; set PHP_BINARY to its executable")
    unittest.main(verbosity=2)
