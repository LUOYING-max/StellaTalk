export const APP_VERSION =
  typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0-dev";
export const APP_BUILD_TIME =
  typeof __APP_BUILD_TIME__ === "string" ? __APP_BUILD_TIME__ : "";
export const APP_COMMIT =
  typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "";

/** Numeric SemVer comparison; Android versionName is always x.y.z here. */
export function compareVersions(left: string, right: string): number {
  const parts = (value: string) =>
    value
      .replace(/-.*$/, "")
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference > 0 ? 1 : -1;
  }
  return 0;
}

export function versionLabel(): string {
  return APP_COMMIT ? `${APP_VERSION} (${APP_COMMIT})` : APP_VERSION;
}
