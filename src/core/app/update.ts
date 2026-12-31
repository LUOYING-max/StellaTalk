import { APP_VERSION, compareVersions } from "./version";

const API_ROOT = (
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8080/api/v1"
).replace(/\/+$/, "");

export interface ReleaseInfo {
  name: string;
  version: string;
  apiVersion: string;
  clientMinVersion: string;
  clientLatestVersion: string;
  androidDownloadUrl: string;
  releaseNotesUrl: string;
  channel: string;
  releaseNotes?: string;
}

export interface UpdateCheck {
  currentVersion: string;
  latestVersion: string;
  serverVersion: string;
  updateAvailable: boolean;
  downloadUrl: string;
  releaseNotesUrl: string;
  releaseNotes: string;
}

export async function checkForUpdate(
  signal?: AbortSignal,
): Promise<UpdateCheck> {
  let response: Response;
  // AbortSignal.timeout is missing in older Android WebViews, which made the
  // automatic check fail silently. Use a plain AbortController instead.
  const controller = signal ? undefined : new AbortController();
  const timer = controller
    ? setTimeout(() => controller.abort(), 8000)
    : undefined;
  try {
    response = await fetch(`${API_ROOT}/version`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: signal ?? controller!.signal,
    });
  } catch {
    throw new Error("无法连接更新服务，请稍后重试。");
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(`更新服务暂时不可用（HTTP ${response.status}）。`);
  }
  const payload = (await response.json()) as {
    data?: Partial<ReleaseInfo>;
    error?: { safeMessage?: string };
  };
  const release = payload.data;
  if (!release) throw new Error(payload.error?.safeMessage || "更新信息格式无效。");
  const latestVersion = release.clientLatestVersion || release.version || APP_VERSION;
  return {
    currentVersion: APP_VERSION,
    latestVersion,
    serverVersion: release.version || "",
    updateAvailable: compareVersions(latestVersion, APP_VERSION) > 0,
    downloadUrl: release.androidDownloadUrl || "",
    releaseNotesUrl: release.releaseNotesUrl || "",
    releaseNotes:
      typeof release.releaseNotes === "string"
        ? release.releaseNotes.slice(0, 4000)
        : "",
  };
}
