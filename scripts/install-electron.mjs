import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(root, ".cache", "electron-downloads");
await mkdir(cache, { recursive: true });
// Electron's installer verifies the archive against the checksum bundled in
// the installed official npm package, including when using a download mirror.
const env = { ...process.env, electron_config_cache: cache };
if (process.argv.includes("--mirror")) env.ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/";
const child = spawn(process.execPath, [join(root, "node_modules", "electron", "install.js")], { cwd: root, env, stdio: "inherit", windowsHide: true, shell: false });
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code) => { process.exitCode = code ?? 1; });
