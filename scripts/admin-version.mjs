import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const source = new URL("admin-version.json", root);
const gradle = new URL("android-admin/app/build.gradle", root);
const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function validateAdminVersion(value) {
  if (
    value.packageName !== "com.stellatalk.admin" ||
    !pattern.test(value.version) ||
    !Number.isInteger(value.versionCode) ||
    value.versionCode < 1 ||
    value.versionCode > 2100000000 ||
    !/^[a-f0-9]{64}$/.test(value.signingCertificateSha256)
  )
    throw new Error("Invalid administrator package/version/versionCode.");
  return value;
}

export function nextAdminVersion(
  current,
  target,
  code = current.versionCode + 1,
) {
  validateAdminVersion(current);
  const parts = current.version.split(".").map(Number);
  const index = ["major", "minor", "patch"].indexOf(target);
  if (index >= 0) {
    parts[index]++;
    parts.fill(0, index + 1);
    target = parts.join(".");
  }
  const result = validateAdminVersion({
    ...current,
    version: target,
    versionCode: code,
  });
  const order = target
    .split(".")
    .map(Number)
    .reduce(
      (order, part, i) =>
        order || Math.sign(part - Number(current.version.split(".")[i])),
      0,
    );
  if (order <= 0 || code <= current.versionCode)
    throw new Error(
      "Both administrator version and versionCode must increase.",
    );
  return result;
}

export function checkAdminVersion() {
  const value = validateAdminVersion(JSON.parse(readFileSync(source, "utf8")));
  const text = readFileSync(gradle, "utf8");
  if (
    text.match(/applicationId\s+['"]([^'"]+)['"]/)?.[1] !== value.packageName ||
    text.match(/versionName\s+['"]([^'"]+)['"]/)?.[1] !== value.version ||
    Number(text.match(/versionCode\s+(\d+)/)?.[1]) !== value.versionCode
  )
    throw new Error(
      "admin-version.json and administrator Gradle version differ.",
    );
  return value;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const [command = "check", target, ...args] = process.argv.slice(2);
    const current = checkAdminVersion();
    if (command === "bump") {
      const index = args.indexOf("--code");
      const value = nextAdminVersion(
        current,
        target,
        index < 0 ? undefined : Number(args[index + 1]),
      );
      if (!args.includes("--dry-run")) {
        const text = readFileSync(gradle, "utf8")
          .replace(
            /versionName\s+['"][^'"]+['"]/,
            `versionName '${value.version}'`,
          )
          .replace(/versionCode\s+\d+/, `versionCode ${value.versionCode}`);
        writeFileSync(gradle, text);
        writeFileSync(source, JSON.stringify(value, null, 2) + "\n");
      }
      console.log(
        `${current.version} (${current.versionCode}) -> ${value.version} (${value.versionCode})`,
      );
    } else if (command === "check") {
      console.log(
        `${current.packageName}: ${current.version} (${current.versionCode})`,
      );
    } else
      throw new Error(
        "Use check or bump <patch|minor|major|x.y.z> [--code N] [--dry-run].",
      );
  } catch (cause) {
    console.error(cause.message);
    process.exitCode = 1;
  }
}
