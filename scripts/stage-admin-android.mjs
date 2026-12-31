import {
  cp,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkAdminVersion } from "./admin-version.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const version = checkAdminVersion();
const source = path.join(root, ".cache/admin-web");
const assets = path.join(root, "android-admin/app/src/main/assets");
const destination = path.join(assets, "public");
const entry = path.join(source, "admin-app.html");
const html = await readFile(entry, "utf8");
if (!html.includes('id="admin-root"') || html.includes('id="app"'))
  throw new Error(
    "Expected the standalone administrator entry, not the chat application.",
  );

await mkdir(assets, { recursive: true });
// Only clear the generated public directory owned by this build.
if (!destination.startsWith(path.join(root, "android-admin") + path.sep))
  throw new Error(
    "The administrator asset destination is outside the project.",
  );
const existing = await lstat(destination).catch((cause) => {
  if (cause.code === "ENOENT") return null;
  throw cause;
});
if (existing?.isSymbolicLink())
  throw new Error("Refusing to replace linked administrator assets.");
await rm(destination, { recursive: true, force: true });
await cp(source, destination, { recursive: true });
await rename(
  path.join(destination, "admin-app.html"),
  path.join(destination, "index.html"),
);
await writeFile(
  path.join(destination, "admin-version.json"),
  JSON.stringify(version, null, 2) + "\n",
);
await writeFile(
  path.join(assets, "capacitor.config.json"),
  JSON.stringify(
    {
      appId: "com.stellatalk.admin",
      appName: "樱绊 管理后台",
      webDir: ".cache/admin-web",
      loggingBehavior: "none",
      server: {
        hostname: "localhost",
        androidScheme: "https",
        cleartext: false,
      },
      android: { allowMixedContent: false, adjustMarginsForEdgeToEdge: "auto" },
      plugins: {},
    },
    null,
    2,
  ) + "\n",
);
await writeFile(path.join(assets, "capacitor.plugins.json"), "[]\n");
console.log(
  "Staged the standalone administrator interface for com.stellatalk.admin.",
);
