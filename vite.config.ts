import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const packagePath = fileURLToPath(new URL("./package.json", import.meta.url));
const packageVersion = JSON.parse(readFileSync(packagePath, "utf8"))
  .version as string;
const buildTime = new Date().toISOString();

function currentCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const commit = currentCommit();
const versionInfo = {
  name: "stellatalk",
  version: packageVersion,
  commit,
  builtAt: buildTime,
  apiVersion: "v1",
};

export default defineConfig({
  // History routing needs root-absolute assets so nested paths resolve correctly.
  base: "/",
  plugins: [
    vue(),
    {
      name: "stellatalk-version-json",
      apply: "build",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "version.json",
          source: `${JSON.stringify(versionInfo, null, 2)}\n`,
        });
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(versionInfo.version),
    __APP_BUILD_TIME__: JSON.stringify(versionInfo.builtAt),
    __APP_COMMIT__: JSON.stringify(versionInfo.commit),
  },
  // Prebundle lazy parsers before editing so the first import cannot reload a draft.
  optimizeDeps: {
    include: ["pdfjs-dist/legacy/build/pdf.mjs", "fflate", "cfb"],
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        admin: fileURLToPath(new URL("./admin.html", import.meta.url)),
      },
    },
  },
  server: {
    port: 4173,
    strictPort: true,
    watch: {
      // Local builds and browser traces must not reload an active conversation.
      ignored: [
        "**/artifacts/**",
        "**/.cache/**",
        "**/android/app/src/main/assets/**",
        "**/backend/target/**",
        "**/output/imagegen/**",
        "**/public/media-packs/**",
      ],
    },
  },
  preview: { port: 4173, strictPort: true },
});
