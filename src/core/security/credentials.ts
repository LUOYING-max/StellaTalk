import { db } from "../../data/db";
import type { CredentialRecord } from "../../data/models";

const vault = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
const storageErrors = new Set<string>();
const revisions = new Map<string, number>();
let generation = 0;
const ITERATIONS = 310_000;
const encoder = new TextEncoder();
const error = (message: string) => new Error(message);
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("stellatalk:credentials")
    : undefined;
function notifyLock(ref?: string) {
  if (ref) {
    revisions.set(ref, (revisions.get(ref) ?? 0) + 1);
    vault.delete(ref);
  } else {
    generation += 1;
    vault.clear();
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("stellatalk:credentials"));
}
if (channel)
  channel.onmessage = (event) => {
    if (event.data?.type === "lock") notifyLock();
    if (event.data?.type === "remove" && typeof event.data.ref === "string")
      notifyLock(event.data.ref);
  };

function validateRef(ref: string) {
  if (!ref || ref.length > 200) throw error("凭据标识无效。");
}
function validateKey(key: string) {
  if (typeof key !== "string" || !key.trim() || key.length > 16_384)
    throw error("请输入有效的 API Key。");
}
function validatePassphrase(passphrase: string) {
  if (
    typeof passphrase !== "string" ||
    passphrase.length < 8 ||
    passphrase.length > 1024
  )
    throw error("加密口令需要 8 至 1024 个字符。");
  if (!globalThis.crypto?.subtle)
    throw error("当前浏览器无法加密凭据，请使用 HTTPS 或 localhost。");
}
function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}
function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}
async function derive(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations = ITERATIONS,
) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function settle(ref: string) {
  await pending.get(ref);
  if (storageErrors.has(ref))
    throw error("凭据存储更新失败，请重试或清理本地数据。");
}

export const credentials = {
  has(ref: string): boolean {
    return vault.has(ref) && !storageErrors.has(ref);
  },
  get(ref: string): string {
    if (storageErrors.has(ref))
      throw error("凭据存储更新失败，请重新设置凭据。");
    const key = vault.get(ref);
    if (!key) throw error("凭据尚未输入或已锁定，请到连接设置中输入或解锁。");
    return key;
  },
  async set(ref: string, key: string): Promise<void> {
    validateRef(ref);
    validateKey(key);
    revisions.set(ref, (revisions.get(ref) ?? 0) + 1);
    vault.set(ref, key.trim());
    storageErrors.delete(ref);
    // 改为仅本次保存时，同时清除旧的加密凭据。
    const previous = pending.get(ref);
    const update = Promise.resolve(previous)
      .catch(() => undefined)
      .then(async () => {
        await db.credentials.delete(ref);
      })
      .catch(() => {
        storageErrors.add(ref);
        throw error("凭据存储更新失败，请重试或清理本地数据。");
      });
    pending.set(ref, update);
    await update;
  },
  async remove(ref: string): Promise<void> {
    notifyLock(ref);
    channel?.postMessage({ type: "remove", ref });
    await pending.get(ref)?.catch(() => undefined);
    await db.credentials.delete(ref);
    pending.delete(ref);
    storageErrors.delete(ref);
  },
  lock(): void {
    notifyLock();
    channel?.postMessage({ type: "lock" });
  },
  async encrypt(ref: string, key: string, passphrase: string): Promise<void> {
    validateRef(ref);
    validateKey(key);
    validatePassphrase(passphrase);
    const epoch = generation;
    const revision = (revisions.get(ref) ?? 0) + 1;
    revisions.set(ref, revision);
    await settle(ref);
    if (generation !== epoch || revisions.get(ref) !== revision)
      throw error("凭据操作已取消，请重新保存。");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const derived = await derive(passphrase, salt);
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(ref) },
      derived,
      encoder.encode(key.trim()),
    );
    const record: CredentialRecord = {
      id: ref,
      ciphertext: encode(new Uint8Array(ciphertext)),
      salt: encode(salt),
      iv: encode(iv),
      kdfParams: { iterations: ITERATIONS, hash: "SHA-256" },
      algorithmVersion: 1,
    };
    if (generation !== epoch || revisions.get(ref) !== revision)
      throw error("凭据操作已取消，请重新保存。");
    await db.credentials.put(record);
    if (generation === epoch && revisions.get(ref) === revision)
      vault.set(ref, key.trim());
  },
  async unlock(ref: string, passphrase: string): Promise<void> {
    validateRef(ref);
    validatePassphrase(passphrase);
    const epoch = generation;
    const revision = revisions.get(ref) ?? 0;
    await settle(ref);
    const record = await db.credentials.get(ref);
    if (!record) throw error("没有已保存的加密凭据，请重新输入 API Key。");
    try {
      if (
        record.algorithmVersion !== 1 ||
        record.kdfParams.hash !== "SHA-256" ||
        record.kdfParams.iterations !== ITERATIONS
      )
        throw error("unsupported");
      const salt = decode(record.salt);
      const iv = decode(record.iv);
      if (
        salt.byteLength !== 16 ||
        iv.byteLength !== 12 ||
        record.ciphertext.length > 30_000
      )
        throw error("invalid");
      const derived = await derive(
        passphrase,
        salt,
        record.kdfParams.iterations,
      );
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(ref) },
        derived,
        decode(record.ciphertext),
      );
      const key = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
      validateKey(key);
      if (generation === epoch && (revisions.get(ref) ?? 0) === revision)
        vault.set(ref, key);
    } catch {
      throw error("无法解锁凭据：口令错误或加密数据已损坏。");
    }
  },
  async isEncrypted(ref: string): Promise<boolean> {
    await settle(ref);
    return Boolean(await db.credentials.get(ref));
  },
};
