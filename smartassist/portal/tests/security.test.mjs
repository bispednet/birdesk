import test from "node:test";
import assert from "node:assert/strict";
import {
  desktopUri,
  normalizeLang,
  releaseIsDownloadable,
  safeUrl,
} from "../src/utils.mjs";

test("language normalization defaults cleanly between Italian and English", () => {
  assert.equal(normalizeLang("en"), "en");
  assert.equal(normalizeLang("en-US"), "en");
  assert.equal(normalizeLang("it-IT"), "it");
  assert.equal(normalizeLang("fr"), "it");
  assert.equal(normalizeLang(undefined), "it");
});

test("native launch only carries a device ID, never credentials or alternate servers", () => {
  assert.equal(desktopUri("123456789"), "birdesk://connection/new/123456789");
  for (const id of [
    "123456?password=secret",
    "123456@evil.example",
    "rustdesk://123456",
    "../123456",
    "1\n23456789",
    "",
  ])
    assert.equal(desktopUri(id), null);
});

test("unverified or malformed release cannot become a client download", () => {
  const release = {
    signature_verified: true,
    sha256: "a".repeat(64),
    download_url: "/downloads/birdesk.exe",
  };
  assert.equal(releaseIsDownloadable(release), true);
  assert.equal(
    releaseIsDownloadable({ ...release, signature_verified: false }),
    false,
  );
  assert.equal(releaseIsDownloadable({ ...release, sha256: "invalid" }), false);
  assert.equal(
    releaseIsDownloadable({ ...release, download_url: "javascript:alert(1)" }),
    false,
  );
});

test("download URL rejects injected schemes, network-path references and URL credentials", () => {
  assert.equal(
    safeUrl("https://bisped.net/download/birdesk.exe"),
    "https://bisped.net/download/birdesk.exe",
  );
  assert.equal(safeUrl("/downloads/birdesk.exe"), "/downloads/birdesk.exe");
  for (const value of [
    "javascript:alert(1)",
    "//evil.example/client.exe",
    "https://user:pass@example.com/client.exe",
    "/\\evil.example/a",
    "/file\nname",
    "data:text/html,hi",
  ])
    assert.equal(safeUrl(value), null);
});
