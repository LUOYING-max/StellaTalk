import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { checkAdminVersion } from "./admin-version.mjs";

const version = checkAdminVersion();
const index = process.argv.indexOf("--manifest");
if (index < 0)
  throw new Error("Use --manifest https://website/download/admin/latest.json");
const url = new URL(process.argv[index + 1]);
if (url.protocol !== "https:" || url.username || url.password)
  throw new Error("The published manifest must use HTTPS without credentials.");
const expected = JSON.parse(
  await readFile(
    new URL("../artifacts/admin-release/latest.json", import.meta.url),
    "utf8",
  ),
);
const response = await fetch(url, {
  cache: "no-store",
  signal: AbortSignal.timeout(15_000),
});
assert.equal(response.ok, true, `Manifest HTTP ${response.status}`);
assert.match(
  response.headers.get("cache-control") || "",
  /no-store/i,
  "Update manifest must disable caching",
);
assert.equal(
  response.headers.get("access-control-allow-origin"),
  "*",
  "Native WebView must be allowed to read public metadata",
);
const actual = await response.json();
for (const field of [
  "packageName",
  "version",
  "versionCode",
  "signingCertificateSha256",
])
  assert.equal(
    actual[field],
    version[field],
    `${field} differs from local version`,
  );
for (const field of ["schemaVersion", "sha256", "size", "downloadUrl"])
  assert.equal(
    actual[field],
    expected[field],
    `${field} differs from staged release`,
  );
const apkUrl = new URL(actual.downloadUrl);
assert.equal(apkUrl.protocol, "https:");
const apk = await fetch(apkUrl, { signal: AbortSignal.timeout(60_000) });
assert.equal(apk.ok, true, `APK HTTP ${apk.status}`);
const bytes = Buffer.from(await apk.arrayBuffer());
assert.equal(bytes.length, actual.size, "Published APK size differs");
assert.equal(
  createHash("sha256").update(bytes).digest("hex"),
  actual.sha256,
  "Published APK checksum differs",
);
console.log(
  `Verified administrator ${actual.version} (${actual.versionCode}), ${bytes.length} bytes, SHA256 ${actual.sha256}`,
);
