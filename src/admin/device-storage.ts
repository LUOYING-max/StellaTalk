import { Capacitor, registerPlugin } from "@capacitor/core";

interface AdminSessionStore {
  read(): Promise<{ value?: string }>;
  write(options: { value: string }): Promise<void>;
  clear(): Promise<void>;
}

let nativeStore: AdminSessionStore | undefined;
const MAX_BYTES = 16 * 1024;

function store(): AdminSessionStore {
  return (nativeStore ??=
    registerPlugin<AdminSessionStore>("AdminSessionStore"));
}

export const isPersistentAdminApp =
  import.meta.env.VITE_ADMIN_STANDALONE === "true" &&
  Capacitor.isNativePlatform();

export async function readAdminDeviceSession(): Promise<string | undefined> {
  if (!isPersistentAdminApp) return;
  const result = await store().read();
  if (result.value === undefined) return;
  if (
    typeof result.value !== "string" ||
    !result.value ||
    new TextEncoder().encode(result.value).length > MAX_BYTES
  ) {
    await store().clear();
    return;
  }
  return result.value;
}

export async function writeAdminDeviceSession(value: string): Promise<void> {
  if (!isPersistentAdminApp) throw new Error("当前环境不支持保存后台登录。");
  if (
    typeof value !== "string" ||
    !value ||
    new TextEncoder().encode(value).length > MAX_BYTES
  )
    throw new Error("后台登录信息无效。");
  await store().write({ value });
}

export async function clearAdminDeviceSession(): Promise<void> {
  if (!isPersistentAdminApp) return;
  await store().clear();
}
