import assert from "node:assert/strict";
import {
  checkAdminVersion,
  nextAdminVersion,
} from "../scripts/admin-version.mjs";

const current = checkAdminVersion();
assert.equal(
  nextAdminVersion(current, "patch").versionCode,
  current.versionCode + 1,
);
assert.equal(nextAdminVersion(current, "minor").version.split(".")[2], "0");
assert.equal(
  nextAdminVersion(current, "major").version.split(".").slice(1).join("."),
  "0.0",
);
assert.equal(nextAdminVersion(current, "99.0.0", 999).version, "99.0.0");
for (const [version, code] of [
  [current.version, current.versionCode + 1],
  ["0.0.1", current.versionCode + 1],
  ["99.0.0", current.versionCode],
  ["99.0.0", current.versionCode - 1],
  ["99.0.0", 1.5],
  ["99.0.0", 2100000001],
  ["01.2.3", 999],
  ["1.2.3-beta", 999],
])
  assert.throws(() => nextAdminVersion(current, version, code));
assert.equal(
  nextAdminVersion(current, "patch").signingCertificateSha256,
  current.signingCertificateSha256,
);
console.log("Administrator version checks passed (13 assertions).");
