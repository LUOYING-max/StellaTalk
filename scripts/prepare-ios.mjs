import { readFileSync, writeFileSync } from "node:fs";

// Capacitor writes Windows path separators into Swift Package Manager's manifest.
if (process.platform === "win32") {
  const manifestPath = new URL(
    "../ios/App/CapApp-SPM/Package.swift",
    import.meta.url,
  );
  const manifest = readFileSync(manifestPath, "utf8");
  const portableManifest = manifest.replace(
    /path: "([^"]+)"/g,
    (_, packagePath) => `path: "${packagePath.replaceAll("\\", "/")}"`,
  );
  writeFileSync(manifestPath, portableManifest, "utf8");
}
