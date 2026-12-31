import { build } from "esbuild";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Buffer } from "node:buffer";

// Keep the server's editable built-in catalog identical to the offline client.
const root = resolve(import.meta.dirname, "..");
const built = await build({
  entryPoints: [resolve(root, "src/data/personalities.ts")],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [
    {
      name: "raw-personality-documents",
      setup(builder) {
        builder.onResolve({ filter: /\?raw$/ }, (args) => ({
          path: resolve(args.resolveDir, args.path.slice(0, -4)),
          namespace: "raw",
        }));
        builder.onLoad({ filter: /.*/, namespace: "raw" }, async (args) => ({
          contents: await readFile(args.path, "utf8"),
          loader: "text",
        }));
      },
    },
  ],
});
const { personalities } = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
);
const target = resolve(
  root,
  "backend/src/main/resources/catalog/builtin-personalities.json",
);
const content = `${JSON.stringify(personalities, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if ((await readFile(target, "utf8")) !== content)
    throw new Error(
      "内置性格目录不同步，请运行 node scripts/sync-personality-catalog.mjs",
    );
} else {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
}
console.log(
  `已${process.argv.includes("--check") ? "校验" : "同步"} ${personalities.length} 个内置性格：${pathToFileURL(target).pathname}`,
);
