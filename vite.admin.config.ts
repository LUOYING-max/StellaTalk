import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";

const root = fileURLToPath(new URL(".", import.meta.url));
const version = JSON.parse(
  readFileSync(new URL("admin-version.json", import.meta.url), "utf8"),
).version as string;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "VITE_");
  const api =
    process.env.VITE_ADMIN_API_BASE_URL ||
    env.VITE_ADMIN_API_BASE_URL ||
    env.VITE_API_BASE_URL;
  if (!api)
    throw new Error(
      "Set VITE_ADMIN_API_BASE_URL or VITE_API_BASE_URL before building the administrator APK.",
    );
  const endpoint = new URL(api);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
  )
    throw new Error(
      "The administrator APK requires a reachable HTTPS API endpoint without embedded credentials.",
    );

  return {
    base: "./",
    publicDir: false,
    plugins: [vue()],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
      __APP_COMMIT__: JSON.stringify(""),
      "import.meta.env.VITE_ADMIN_STANDALONE": JSON.stringify("true"),
      "import.meta.env.VITE_ADMIN_API_BASE_URL": JSON.stringify(
        api.replace(/\/+$/, ""),
      ),
    },
    build: {
      outDir: ".cache/admin-web",
      emptyOutDir: true,
      rollupOptions: {
        input: fileURLToPath(new URL("admin-app.html", import.meta.url)),
      },
    },
  };
});
