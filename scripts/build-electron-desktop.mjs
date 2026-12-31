import { build, Platform, Arch } from "electron-builder";
import { build as bundle } from "esbuild";
import { createRequire } from "node:module";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ID, APP_NAME, SITE_URL } from "../desktop/config.mjs";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const staging = join(root, ".cache", `electron-desktop-app-${version}`);
const output = join(root, "artifacts", `stellatalk-desktop-${version}`);
const files = ["desktop/config.mjs", "desktop/main.mjs", "desktop/preload.cjs", "desktop/dsh-transport.mjs", "desktop/THIRD_PARTY_NOTICES.txt", "desktop/offline.html", "desktop/offline.css", "assets/android-icon.png"];

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("This build targets Windows x64.");
for (const file of files) {
  await mkdir(dirname(join(staging, file)), { recursive: true });
  await copyFile(join(root, file), join(staging, file));
}
// Bundle the small native transport with its ws dependency into the isolated app.
await bundle({ entryPoints: [join(root, "desktop/dsh-transport.mjs")],
  outfile: join(staging, "desktop/dsh-transport.mjs"), bundle: true, platform: "node", format: "esm",
  target: "node22", external: ["bufferutil", "utf-8-validate"], banner: { js: 'import { createRequire as dshCreateRequire } from "node:module"; const require = dshCreateRequire(import.meta.url);' } });
await writeFile(join(staging, "package.json"), JSON.stringify({
  name: "stellatalk-desktop", version, private: true, type: "module",
  description: "樱绊 桌面客户端", author: "樱绊", main: "desktop/main.mjs",
}, null, 2) + "\n");

process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??= "https://npmmirror.com/mirrors/electron-builder-binaries/";
const artifacts = await build({
  projectDir: staging,
  prepackaged: process.argv.includes("--prepackaged") ? join(output, "win-unpacked") : undefined,
  targets: Platform.WINDOWS.createTarget(process.argv.includes("--dir") ? ["dir"] : process.argv.includes("--portable") ? ["portable"] : ["nsis"], Arch.x64),
  config: {
    appId: APP_ID,
    productName: APP_NAME,
    directories: { output },
    electronDist: dirname(require("electron")),
    electronVersion: require("electron/package.json").version,
    beforeBuild: async () => false,
    npmRebuild: false,
    asar: true,
    files: ["package.json", ...files],
    afterPack: async (context) => {
      const { listPackage } = require("@electron/asar");
      const allowed = new Set(["package.json", "desktop", "assets", ...files]);
      for (const entry of listPackage(join(context.appOutDir, "resources", "app.asar"))) {
        const file = entry.replaceAll("\\", "/").replace(/^\//u, "");
        if (!allowed.has(file)) throw new Error(`Unexpected application file: ${file}`);
      }
    },
    win: { executableName: APP_NAME, icon: join(root, "assets", "desktop-icon.ico"), signExecutable: false },
    nsis: {
      artifactName: `樱绊-Setup-${version}-windows-x64.exe`,
      oneClick: false, perMachine: false, allowElevation: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true, createStartMenuShortcut: true,
      shortcutName: APP_NAME, runAfterFinish: false,
    },
    portable: { artifactName: `樱绊-${version}-windows-x64-portable.exe`, requestExecutionLevel: "user" },
  },
});

const checksums = [];
for (const artifact of artifacts) {
  const bytes = await readFile(artifact);
  checksums.push(`${createHash("sha256").update(bytes).digest("hex")}  ${relative(output, artifact)}`);
}
await writeFile(join(output, "SHA256SUMS.txt"), checksums.join("\n") + "\n");
await writeFile(join(output, "使用说明.txt"), `${APP_NAME} ${version} · Windows x64\n\n双击 portable.exe 便携版直接运行，或使用 Setup 安装版创建桌面快捷方式。\n访问 ${SITE_URL}，需要联网；网站更新后桌面版刷新即可使用。\nAlt 显示菜单，Ctrl+R / F5 刷新，Ctrl+Home 返回首页。\n数据保存在 %APPDATA%\\T-link，与浏览器分别保存，远程主机内容仍由 DSH 管理。\n登录有效期沿用网站规则，退出后可能需要重新登录。\n`);
console.log(`Desktop application ready: ${output}`);
