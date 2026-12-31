import { Capacitor, registerPlugin } from "@capacitor/core";

export interface ProactiveNativeOptions {
  apiBaseUrl: string;
  userId: string;
  accessToken: string;
  enabled: boolean;
}

interface ProactiveInboxPlugin {
  configure(options: ProactiveNativeOptions): Promise<void>;
  clear(): Promise<void>;
  markSeen(options: {
    userId: string;
    ids: string[];
    notificationIds?: number[];
  }): Promise<void>;
  getSeen(options: { userId: string }): Promise<{ ids: string[] }>;
}

const native = registerPlugin<ProactiveInboxPlugin>("ProactiveInbox");
let pending: Promise<void> = Promise.resolve();
let epoch = 0;

function serialized(operation: () => Promise<void>): Promise<void> {
  const next = pending.catch(() => {}).then(operation);
  pending = next;
  return next;
}

// 实时推送暂缓：相关草稿已隔离至 docs/deferred-realtime-push，不初始化第三方 SDK。
/** Android performs a best-effort network poll about every 15 minutes. */
export function proactiveNativeSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function syncProactiveNative(
  options: ProactiveNativeOptions,
): Promise<void> {
  if (!proactiveNativeSupported()) return;
  if (!options.enabled) return clearProactiveNative();
  const captured = epoch;
  await serialized(async () => {
    if (captured === epoch) await native.configure(options);
  });
}

export async function clearProactiveNative(): Promise<void> {
  if (!proactiveNativeSupported()) return;
  epoch++;
  await serialized(() => native.clear());
}

/** Share frontend deliveries with the native dedupe cursor, scoped to the account. */
export async function markProactiveNativeSeen(
  userId: string,
  ids: string[],
  notificationIds: number[] = [],
): Promise<void> {
  if (!proactiveNativeSupported() || !ids.length) return;
  const delivered = [
    ...new Set(
      notificationIds.filter(
        (id) => Number.isInteger(id) && id > 0 && id <= 0x7fffffff,
      ),
    ),
  ].slice(-500);
  await native.markSeen({
    userId,
    ids: ids.slice(-500),
    ...(delivered.length ? { notificationIds: delivered } : {}),
  });
}

/** Native deliveries suppress repeated system notifications after opening the app. */
export async function readProactiveNativeSeen(
  userId: string,
): Promise<string[]> {
  if (!proactiveNativeSupported()) return [];
  await pending.catch(() => {});
  const result = await native.getSeen({ userId });
  return Array.isArray(result.ids)
    ? result.ids
        .filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && id.length <= 300,
        )
        .slice(-500)
    : [];
}
