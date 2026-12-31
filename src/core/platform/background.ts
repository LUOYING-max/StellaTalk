import { reactive } from "vue";
import { db } from "../../data/db";
import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";
import {
  getSystemNotificationPermission,
  requestSystemNotificationPermission,
} from "./notifications";

export interface BackgroundExecutionStatus {
  supported: boolean;
  enabled: boolean;
  running: boolean;
  batteryOptimizationsIgnored: boolean;
  notificationAllowed: boolean;
  lastHeartbeatAt: number;
  lastStopReason?: string;
}

interface BackgroundExecutionPlugin {
  getStatus(): Promise<BackgroundExecutionStatus>;
  start(options?: { resumeOnly?: boolean }): Promise<BackgroundExecutionStatus>;
  stop(): Promise<BackgroundExecutionStatus>;
  acknowledge(options: {
    timestamp: number;
  }): Promise<BackgroundExecutionStatus>;
  openBatterySettings(): Promise<{ opened: boolean }>;
  openAppSettings(): Promise<{ opened: boolean }>;
  addListener(
    event: "tick",
    listener: (event: { timestamp: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    event: "stateChanged",
    listener: (status: BackgroundExecutionStatus) => void,
  ): Promise<PluginListenerHandle>;
}

const nativeBackground = registerPlugin<BackgroundExecutionPlugin>(
  "BackgroundExecution",
);
const NATIVE_TASK_MIGRATION = "native-tasks:legacy-keepalive-retired:v1";
const unsupported = (): BackgroundExecutionStatus => ({
  supported: false,
  enabled: false,
  running: false,
  batteryOptimizationsIgnored: false,
  notificationAllowed: false,
  lastHeartbeatAt: 0,
});

export const backgroundRuntime = reactive({
  ...unsupported(),
  busy: false,
  error: "",
});

let stateRevision = 0;
let actionRevision = 0;
let installationRevision = 0;
let preparation:
  { action: number; installation: number; promise: Promise<void> } | undefined;
const isAndroid = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
const visible = () =>
  typeof document === "undefined" || document.visibilityState !== "hidden";

function publish(status: BackgroundExecutionStatus): void {
  Object.assign(backgroundRuntime, {
    ...unsupported(),
    ...status,
    lastStopReason: status.lastStopReason,
  });
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export async function refreshBackgroundStatus(): Promise<BackgroundExecutionStatus> {
  const revision = ++stateRevision;
  if (!isAndroid()) {
    const status = unsupported();
    publish(status);
    backgroundRuntime.error = "";
    return status;
  }
  // An Android bridge error is retryable, rather than a Web-only capability.
  backgroundRuntime.supported = true;
  try {
    const status = await nativeBackground.getStatus();
    if (revision === stateRevision) {
      publish(status);
      backgroundRuntime.error = "";
    }
    return status;
  } catch (error) {
    if (revision === stateRevision)
      backgroundRuntime.error = message(error, "无法读取后台运行状态。");
    throw error;
  }
}

export async function enableBackgroundExecution(): Promise<BackgroundExecutionStatus> {
  if (!isAndroid()) return refreshBackgroundStatus();
  const action = ++actionRevision;
  backgroundRuntime.busy = true;
  backgroundRuntime.error = "";
  try {
    // A deliberate choice in the new settings must survive the one-time migration.
    await db.settings.put({ key: NATIVE_TASK_MIGRATION, value: true });
    let permission = await getSystemNotificationPermission();
    if (permission !== "granted")
      permission = await requestSystemNotificationPermission();
    if (action !== actionRevision) throw new Error("后台运行操作已更新。");
    if (permission !== "granted") {
      backgroundRuntime.notificationAllowed = false;
      backgroundRuntime.running = false;
      throw new Error("未获系统通知权限，后台运行未开启。请先允许通知。");
    }
    await nativeBackground.start();
    if (action !== actionRevision) throw new Error("后台运行操作已更新。");
    const status = await refreshBackgroundStatus();
    if (!status.running)
      throw new Error("后台运行尚未启动，请检查系统通知和后台运行设置。");
    return status;
  } catch (error) {
    if (action === actionRevision)
      backgroundRuntime.error = message(error, "后台运行启动失败。");
    throw error;
  } finally {
    if (action === actionRevision) backgroundRuntime.busy = false;
  }
}

export async function disableBackgroundExecution(): Promise<BackgroundExecutionStatus> {
  if (!isAndroid()) return refreshBackgroundStatus();
  const action = ++actionRevision;
  backgroundRuntime.busy = true;
  backgroundRuntime.error = "";
  try {
    const stopped = await nativeBackground.stop();
    if (action === actionRevision) {
      stateRevision++;
      publish(stopped);
    }
    const status = await refreshBackgroundStatus();
    if (status.running) throw new Error("后台运行仍在运行，请重试停止。");
    return status;
  } catch (error) {
    if (action === actionRevision)
      backgroundRuntime.error = message(error, "后台运行停止失败，请重试。");
    throw error;
  } finally {
    if (action === actionRevision) backgroundRuntime.busy = false;
  }
}

/** Retire the old scheduled-task idle card once; never interrupt a live chat. */
export async function retireLegacyTaskKeepalive(
  isIdle: () => boolean,
): Promise<void> {
  if (!isAndroid() || !isIdle() || backgroundRuntime.busy) return;
  if ((await db.settings.get(NATIVE_TASK_MIGRATION))?.value === true) return;
  const action = actionRevision;
  await refreshBackgroundStatus();
  if (!isIdle() || action !== actionRevision || backgroundRuntime.busy) return;
  if (backgroundRuntime.enabled || backgroundRuntime.running)
    await disableBackgroundExecution();
  await db.settings.put({ key: NATIVE_TASK_MIGRATION, value: true });
}

export async function openBackgroundBatterySettings(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    return (await nativeBackground.openBatterySettings()).opened;
  } catch {
    return false;
  }
}

export async function openBackgroundAppSettings(): Promise<boolean> {
  if (!isAndroid()) return false;
  try {
    return (await nativeBackground.openAppSettings()).opened;
  } catch {
    return false;
  }
}

/** Restore only previously authorized background execution; never prompt or block chat. */
function prepareBackground(isCurrent: () => boolean): Promise<void> {
  if (!isAndroid() || !visible() || !isCurrent() || backgroundRuntime.busy)
    return Promise.resolve();
  const action = actionRevision;
  const installation = installationRevision;
  if (
    preparation?.action === action &&
    preparation.installation === installation
  )
    return preparation.promise;

  const current = () =>
    isCurrent() &&
    installation === installationRevision &&
    action === actionRevision &&
    visible() &&
    !backgroundRuntime.busy;
  const pending = { action, installation, promise: Promise.resolve() };
  preparation = pending;
  pending.promise = (async () => {
    let revision = stateRevision;
    try {
      const read = refreshBackgroundStatus();
      revision = stateRevision;
      const status = await read;
      if (
        !current() ||
        revision !== stateRevision ||
        !status.supported ||
        !status.enabled ||
        status.running ||
        !status.notificationAllowed
      )
        return;
      const permission = await getSystemNotificationPermission();
      if (
        !current() ||
        revision !== stateRevision ||
        !backgroundRuntime.enabled ||
        backgroundRuntime.running ||
        !backgroundRuntime.notificationAllowed ||
        permission !== "granted"
      )
        return;
      // Native also checks enabled on its own queue, after any notification Stop action.
      await nativeBackground.start({ resumeOnly: true });
      if (current()) await refreshBackgroundStatus();
    } catch (error) {
      // A foreground chat remains available when background support cannot recover.
      // Do not replace newer stop events or explicit settings actions with a late error.
      if (current() && revision === stateRevision)
        backgroundRuntime.error = message(error, "后台运行暂时不可用。");
    }
  })().finally(() => {
    if (preparation === pending) preparation = undefined;
  });
  return pending.promise;
}

/** Best-effort native recovery before manual chat; an initial opt-in stays explicit. */
export function prepareChatBackground(): Promise<void> {
  return prepareBackground(() => true);
}

/** One installer per app; disposal removes listeners without stopping the service. */
export function installBackgroundExecution(
  onTick: () => void | Promise<void>,
): () => void {
  if (!isAndroid()) {
    publish(unsupported());
    return () => {};
  }
  let disposed = false;
  const installation = ++installationRevision;
  let lastTick = -1;
  const report = (error: unknown) => {
    if (!disposed)
      backgroundRuntime.error = message(error, "后台运行暂时不可用。");
  };
  const tick = (event: { timestamp: number }) => {
    if (disposed || !Number.isFinite(event.timestamp)) return;
    const revision = stateRevision;
    // A long-running AI request must not delay the next native heartbeat.
    void nativeBackground
      .acknowledge({ timestamp: event.timestamp })
      .then((status) => {
        if (disposed || event.timestamp < lastTick) return;
        if (revision === stateRevision) publish(status);
        if (
          !status.running ||
          !backgroundRuntime.running ||
          event.timestamp <= lastTick
        )
          return;
        lastTick = event.timestamp;
        try {
          void Promise.resolve(onTick()).catch(report);
        } catch (error) {
          report(error);
        }
      })
      .catch(report);
  };
  const stateChanged = (status: BackgroundExecutionStatus) => {
    if (disposed) return;
    stateRevision++;
    publish(status);
    backgroundRuntime.error = "";
  };
  const listeners = [
    nativeBackground.addListener("tick", tick),
    nativeBackground.addListener("stateChanged", stateChanged),
  ];
  for (const listener of listeners) void listener.catch(report);

  const restore = () => {
    if (!disposed && visible())
      void prepareBackground(
        () => !disposed && installation === installationRevision,
      );
  };
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", restore);
  if (typeof window !== "undefined") window.addEventListener("focus", restore);
  restore();

  return () => {
    if (disposed) return;
    disposed = true;
    if (installation === installationRevision) installationRevision++;
    // Also invalidate an outstanding read initiated by this installation.
    stateRevision++;
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", restore);
    if (typeof window !== "undefined")
      window.removeEventListener("focus", restore);
    for (const listener of listeners)
      void listener.then((handle) => handle.remove()).catch(() => {});
  };
}
