import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";

export interface AppUpdaterStatus {
  supported: boolean;
  canInstall: boolean;
  versionName: string;
  versionCode: number;
}

export interface ApkUpdateRequest {
  url: string;
  version: string;
  fileName: string;
  packageName?: string;
  versionCode?: number;
  sha256?: string;
}

export interface ApkUpdateStart {
  state: "downloading" | "permissionRequired";
}

export type AppUpdaterEventName = "progress" | "completed" | "failed";

export interface AppUpdaterEventPayload {
  percent?: number;
  message?: string;
}

interface NativeAppUpdaterPlugin {
  getStatus(): Promise<unknown>;
  startUpdate(
    options: ApkUpdateRequest,
  ): Promise<{ state?: string } | undefined>;
  cancelUpdate(): Promise<void>;
  openInstallPermissionSettings(): Promise<void>;
  addListener(
    event: AppUpdaterEventName,
    listener: (event: AppUpdaterEventPayload) => void,
  ): Promise<PluginListenerHandle>;
}

const AppUpdater = registerPlugin<NativeAppUpdaterPlugin>("AppUpdater");

/** In-app update requires the bundled Android shell; the web build opens the APK URL instead. */
export function isInAppUpdateSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function readUpdaterStatus(): Promise<AppUpdaterStatus> {
  const payload = (await AppUpdater.getStatus()) as
    Partial<AppUpdaterStatus> | undefined;
  return {
    supported: payload?.supported !== false,
    canInstall: payload?.canInstall !== false,
    versionName:
      typeof payload?.versionName === "string" ? payload.versionName : "",
    versionCode:
      typeof payload?.versionCode === "number" ? payload.versionCode : 0,
  };
}

export async function beginApkUpdate(
  request: ApkUpdateRequest,
): Promise<ApkUpdateStart> {
  if (!isInAppUpdateSupported()) throw new Error("当前环境不支持应用内更新。");
  if (!/^https:\/\//i.test(request.url))
    throw new Error("更新下载地址不是 HTTPS，已停止更新。");
  const result = await AppUpdater.startUpdate(request);
  return {
    state:
      result?.state === "permissionRequired"
        ? "permissionRequired"
        : "downloading",
  };
}

export function cancelApkUpdate(): Promise<void> {
  return AppUpdater.cancelUpdate();
}

export function openInstallPermissionSettings(): Promise<void> {
  return AppUpdater.openInstallPermissionSettings();
}

export function onAppUpdaterEvent(
  event: AppUpdaterEventName,
  listener: (event: AppUpdaterEventPayload) => void,
): Promise<PluginListenerHandle> {
  return AppUpdater.addListener(event, listener);
}

/** Keep the APK name stable and safe for the native download destination. */
export function apkFileName(url: string, version: string): string {
  const fallback = `樱绊-${version || "update"}.apk`;
  try {
    const name = new URL(url).pathname.split("/").pop() || "";
    const safe = name.replace(/[^A-Za-z0-9._-]/g, "_");
    if (safe.endsWith(".apk") && !safe.includes("..") && safe.length <= 80)
      return safe;
  } catch {
    // Fall through to the version-derived name.
  }
  return fallback;
}
