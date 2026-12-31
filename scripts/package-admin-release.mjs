import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { checkAdminVersion } from "./admin-version.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const version = checkAdminVersion();
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
if (!args.includes("--apk") || !args.includes("--certificate"))
  throw new Error(
    "Use --apk PATH --certificate SHA256 [--base-url HTTPS_URL].",
  );
const certificate = option("--certificate").toLowerCase().replaceAll(":", "");
if (!/^[a-f0-9]{64}$/.test(certificate))
  throw new Error("Invalid signing certificate SHA256.");
if (certificate !== version.signingCertificateSha256)
  throw new Error(
    "Administrator signing certificate changed; this APK cannot upgrade existing installations.",
  );
const env = loadEnv("production", root, "VITE_");
const api =
  process.env.VITE_ADMIN_API_BASE_URL ||
  env.VITE_ADMIN_API_BASE_URL ||
  env.VITE_API_BASE_URL;
const base = new URL(
  args.includes("--base-url")
    ? option("--base-url")
    : process.env.VITE_ADMIN_UPDATE_URL || env.VITE_ADMIN_UPDATE_URL
      ? "./"
      : "/download/admin/",
  process.env.VITE_ADMIN_UPDATE_URL || env.VITE_ADMIN_UPDATE_URL || api,
);
if (
  base.protocol !== "https:" ||
  base.username ||
  base.password ||
  base.search ||
  base.hash ||
  !base.pathname.endsWith("/")
)
  throw new Error("The release base URL must be HTTPS and end with /.");
const bytes = await readFile(path.resolve(option("--apk")));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const fileName = `stellatalk-admin-${version.version}-${version.versionCode}.apk`;
const staging = path.join(root, "artifacts/admin-release");
const previousText = await readFile(
  path.join(staging, "latest.json"),
  "utf8",
).catch((cause) => {
  if (cause.code === "ENOENT") return null;
  throw cause;
});
if (previousText) {
  const previous = JSON.parse(previousText);
  if (
    previous.versionCode > version.versionCode ||
    (previous.versionCode === version.versionCode &&
      (previous.version !== version.version || previous.sha256 !== sha256))
  )
    throw new Error(
      "Administrator release would downgrade or reuse an existing versionCode with different content.",
    );
}
const output = path.join(staging, version.version);
await mkdir(output, { recursive: true });
const target = path.join(output, fileName);
const existing = await readFile(target).catch((cause) => {
  if (cause.code === "ENOENT") return null;
  throw cause;
});
if (existing && createHash("sha256").update(existing).digest("hex") !== sha256)
  throw new Error(
    "This administrator version already has a different APK. Bump the version before distributing another build.",
  );
let commit = "";
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
} catch {
  /* Optional source metadata. */
}
const notes = await readFile(
  path.join(root, "docs/releases", `admin-${version.version}.md`),
  "utf8",
);
const manifest = {
  schemaVersion: 1,
  ...version,
  sha256,
  size: bytes.length,
  downloadUrl: new URL(`${version.version}/${fileName}`, base).href,
  releaseNotes: notes.trim(),
  publishedAt: new Date().toISOString(),
  signingCertificateSha256: certificate,
  commit,
};
await copyFile(path.resolve(option("--apk")), target);
await writeFile(target + ".sha256", `${sha256}  ${fileName}\n`);
await writeFile(
  path.join(output, "release.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
await writeFile(
  path.join(staging, "latest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
await writeFile(
  path.join(staging, "nginx-admin-download.conf"),
  `# Merge these locations into the existing HTTPS website server block.
location = /download/admin/latest.json {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    add_header Access-Control-Allow-Origin "*" always;
    try_files $uri =404;
}
location ^~ /download/admin/ {
    types { application/vnd.android.package-archive apk; application/json json; text/plain sha256; }
    default_type application/octet-stream;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header Access-Control-Allow-Origin "*" always;
    try_files $uri =404;
}
`,
);
console.log(
  JSON.stringify(
    {
      directory: output,
      manifest: path.join(staging, "latest.json"),
      version: version.version,
      versionCode: version.versionCode,
      sha256,
      url: manifest.downloadUrl,
    },
    null,
    2,
  ),
);
