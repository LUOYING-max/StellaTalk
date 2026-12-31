#!/usr/bin/env node
/**
 * Client version management.
 *
 *   npm run version:check
 *   npm run version:bump -- patch
 *   npm run version:bump -- minor --dry-run
 *   npm run version:bump -- 1.2.0 --code 40
 *   npm run version:bump:backend -- patch
 *
 * The client version is stored in package.json and mirrored into
 * android/app/build.gradle. versionCode always moves forward when a bump is
 * written, because Android will not install an APK with a lower value.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagePath = resolve(root, "package.json");
const lockPath = resolve(root, "package-lock.json");
const gradlePath = resolve(root, "android/app/build.gradle");
const pomPath = resolve(root, "backend/pom.xml");

const plainVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const anyVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

function read(path) {
  return readFileSync(path, "utf8");
}

function readGradleVersion() {
  const text = read(gradlePath);
  const name = text.match(/versionName\s+"([^"]+)"/)?.[1];
  const code = Number(text.match(/versionCode\s+(\d+)/)?.[1]);
  if (!name || !Number.isInteger(code))
    throw new Error("Cannot read versionName/versionCode from android/app/build.gradle");
  return { name, code };
}

function readPomVersion() {
  const text = read(pomPath);
  const match = text.match(
    /<artifactId>stellatalk-backend<\/artifactId>\s*<version>([^<]+)<\/version>/,
  );
  if (!match) throw new Error("Cannot read the project version from backend/pom.xml");
  return match[1];
}

function nextVersion(current, target, { snapshot = false } = {}) {
  if (anyVersion.test(target)) return target;
  const base = current.replace(/-SNAPSHOT$/, "");
  const match = base.match(plainVersion);
  if (!match) throw new Error(`Unsupported current version: ${current}`);
  let [major, minor, patch] = match.slice(1).map(Number);
  if (target === "patch") patch += 1;
  else if (target === "minor") {
    minor += 1;
    patch = 0;
  } else if (target === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else {
    throw new Error("Use patch, minor, major or an explicit x.y.z version");
  }
  return `${major}.${minor}.${patch}${snapshot ? "-SNAPSHOT" : ""}`;
}

function writePackageVersion(version) {
  const pkg = JSON.parse(read(packagePath));
  pkg.version = version;
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  if (existsSync(lockPath)) {
    const lock = JSON.parse(read(lockPath));
    lock.version = version;
    if (lock.packages?.[""]) lock.packages[""].version = version;
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  }
}

function writeGradleVersion(version, code) {
  let text = read(gradlePath);
  text = text.replace(/versionCode\s+\d+/, `versionCode ${code}`);
  text = text.replace(/versionName\s+"[^"]+"/, `versionName "${version}"`);
  writeFileSync(gradlePath, text, "utf8");
}

function writePomVersion(version) {
  const text = read(pomPath).replace(
    /(<artifactId>stellatalk-backend<\/artifactId>\s*<version>)[^<]+(<\/version>)/,
    `$1${version}$2`,
  );
  writeFileSync(pomPath, text, "utf8");
}

function options(args) {
  const dryRun = args.includes("--dry-run");
  const codeIndex = args.indexOf("--code");
  const code = codeIndex >= 0 ? Number(args[codeIndex + 1]) : undefined;
  if (codeIndex >= 0 && !Number.isInteger(code))
    throw new Error("--code requires an integer");
  return { dryRun, code };
}

function check() {
  const pkg = JSON.parse(read(packagePath));
  const gradle = readGradleVersion();
  const pom = readPomVersion();
  const problems = [];
  if (!plainVersion.test(pkg.version))
    problems.push(`package.json version is not x.y.z: ${pkg.version}`);
  if (!plainVersion.test(gradle.name))
    problems.push(`Android versionName is not x.y.z: ${gradle.name}`);
  if (pkg.version !== gradle.name)
    problems.push(
      `Version mismatch: package.json ${pkg.version} != Android ${gradle.name}`,
    );
  if (!Number.isInteger(gradle.code) || gradle.code < 1)
    problems.push(`Android versionCode is invalid: ${gradle.code}`);

  console.log(`client:  ${pkg.version} / versionCode ${gradle.code}`);
  console.log(`backend: ${pom}`);
  if (problems.length) {
    for (const problem of problems) console.error(`ERROR ${problem}`);
    process.exitCode = 1;
  } else {
    console.log("Version files are consistent.");
  }
}

function bumpClient(args) {
  const target = args[0];
  if (!target) throw new Error("Usage: version.mjs bump <patch|minor|major|x.y.z>");
  const { dryRun, code } = options(args.slice(1));
  const pkg = JSON.parse(read(packagePath));
  const gradle = readGradleVersion();
  const version = nextVersion(pkg.version, target);
  const nextCode = code ?? gradle.code + 1;
  if (!Number.isInteger(nextCode) || nextCode < 1)
    throw new Error("versionCode must be a positive integer");

  console.log(
    `${dryRun ? "Would update" : "Updating"}: ${pkg.version} -> ${version}`,
  );
  console.log(
    `${dryRun ? "Would update" : "Updating"}: versionCode ${gradle.code} -> ${nextCode}`,
  );
  if (!dryRun) {
    writePackageVersion(version);
    writeGradleVersion(version, nextCode);
  }
}

function bumpBackend(args) {
  const target = args[0];
  if (!target) throw new Error("Usage: version.mjs backend <patch|minor|major|x.y.z>");
  const { dryRun } = options(args.slice(1));
  const current = readPomVersion();
  const snapshot = current.endsWith("-SNAPSHOT");
  const version = nextVersion(current, target, { snapshot });
  console.log(`${dryRun ? "Would update" : "Updating"} backend: ${current} -> ${version}`);
  if (!dryRun) writePomVersion(version);
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === "check") check();
  else if (command === "bump") bumpClient(args);
  else if (command === "backend") bumpBackend(args);
  else {
    console.log(
      [
        "Usage:",
        "  node scripts/version.mjs check",
        "  node scripts/version.mjs bump <patch|minor|major|x.y.z> [--code N] [--dry-run]",
        "  node scripts/version.mjs backend <patch|minor|major|x.y.z> [--dry-run]",
      ].join("\n"),
    );
    process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(`version: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
