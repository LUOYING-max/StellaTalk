import { ref } from "vue";
import adminVersion from "../../admin-version.json";
import { compareVersions } from "../core/app/version";
import { readUpdaterStatus } from "../core/platform/app-updater";

export const ADMIN_VERSION = adminVersion;
export interface AdminRelease {
  schemaVersion: 1;
  packageName: string;
  version: string;
  versionCode: number;
  sha256: string;
  size: number;
  downloadUrl: string;
  releaseNotes: string;
  publishedAt: string;
}
export interface AdminUpdateCheck {
  currentVersion: string;
  currentVersionCode: number;
  updateAvailable: boolean;
  release: AdminRelease;
}

const api =
  import.meta.env.VITE_ADMIN_API_BASE_URL || import.meta.env.VITE_API_BASE_URL;
export function adminUpdateUrl(): string {
  const address =
    import.meta.env.VITE_ADMIN_UPDATE_URL ||
    (api ? new URL("/download/admin/latest.json", api).href : "");
  if (!secureUrl(address)) throw new Error("未配置有效的管理端更新地址。");
  return address;
}

function secureUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" && !url.username && !url.password && !url.hash
    );
  } catch {
    return false;
  }
}

export function parseAdminRelease(input: unknown): AdminRelease {
  if (!input || typeof input !== "object")
    throw new Error("管理端更新信息格式无效。");
  const value = input as Partial<AdminRelease>;
  if (
    value.schemaVersion !== 1 ||
    value.packageName !== ADMIN_VERSION.packageName ||
    typeof value.version !== "string" ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value.version) ||
    !Number.isInteger(value.versionCode) ||
    value.versionCode! < 1 ||
    value.versionCode! > 2100000000 ||
    typeof value.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(value.sha256) ||
    !Number.isSafeInteger(value.size) ||
    value.size! < 1024 ||
    !secureUrl(value.downloadUrl) ||
    !new URL(value.downloadUrl).pathname.endsWith(".apk") ||
    typeof value.releaseNotes !== "string" ||
    value.releaseNotes.length > 20_000 ||
    typeof value.publishedAt !== "string" ||
    !Number.isFinite(Date.parse(value.publishedAt))
  )
    throw new Error("管理端更新信息校验失败，请联系管理员检查发布文件。");
  return value as AdminRelease;
}

export async function checkAdminUpdate(
  signal?: AbortSignal,
): Promise<AdminUpdateCheck> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 10_000);
  try {
    const status = await readUpdaterStatus();
    if (
      !status.supported ||
      !status.versionName ||
      !Number.isInteger(status.versionCode) ||
      status.versionCode < 1
    )
      throw new Error("无法读取管理端安装版本，请重新打开应用后重试。");
    const response = await fetch(adminUpdateUrl(), {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(
        `更新服务暂时不可用（HTTP ${response.status}），请稍后重试。`,
      );
    const release = parseAdminRelease(await response.json());
    const newerCode = release.versionCode > status.versionCode;
    const order = compareVersions(release.version, status.versionName);
    if (newerCode && order <= 0)
      throw new Error("管理端发布版本号与版本码不一致，已停止更新。");
    return {
      currentVersion: status.versionName,
      currentVersionCode: status.versionCode,
      updateAvailable: newerCode && order > 0,
      release,
    };
  } catch (cause) {
    if (
      cause instanceof Error &&
      cause.name !== "AbortError" &&
      !(cause instanceof TypeError)
    )
      throw cause;
    throw new Error("无法连接管理端更新服务，请检查网络后重试。");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export const adminUpdateRequest = ref(0);
export const adminUpdateChecking = ref(false);
export const adminUpdateMessage = ref("");
export function requestAdminUpdateCheck() {
  adminUpdateRequest.value++;
}
