import { Capacitor } from "@capacitor/core";
import {
  activeAccountId,
  db,
  legacyCredentialFallbackEnabled,
} from "../../data/db";
import type { CredentialRecord } from "../../data/models";
import { nativeCredentials } from "../platform/secure-credentials";

const DEVICE_KEY = "security:device-key:v1";
const vault = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
const storageErrors = new Set<string>();
const legacyRefs = new Set<string>();
const revisions = new Map<string, number>();
const encoder = new TextEncoder();
let generation = 0;
let clearing: Promise<void> | undefined;

const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("stellatalk:credentials")
    : undefined;

function changed() {
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("stellatalk:credentials"));
}

function invalidate(ref?: string) {
  if (ref) {
    revisions.set(ref, (revisions.get(ref) ?? 0) + 1);
    vault.delete(ref);
  } else {
    generation++;
    vault.clear();
  }
  changed();
}

if (channel)
  channel.onmessage = (event) => {
    if (event.data?.type === "reset") invalidate();
    if (typeof event.data?.ref !== "string") return;
    const ref = event.data.ref;
    invalidate(ref);
    if (event.data.type === "changed")
      void credentials.restore([ref]).catch(() => undefined);
  };

function validateRef(ref: string) {
  if (!ref || ref.length > 200) throw new Error("凭据标识无效。");
}

function compactHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Android credentials live in one device-wide Keystore namespace, so a bare
 * reference would let another account read a key after a backup import or a
 * ref collision. The account id is part of the native key; refs long enough to
 * exceed the plugin's 200-character limit fall back to a stable hash.
 */
function nativeCredentialRef(ref: string): string {
  const account = activeAccountId();
  if (!account) return ref;
  const scoped = `${account}:${ref}`;
  return scoped.length <= 200 ? scoped : `${account}:h:${compactHash(ref)}`;
}

function validateKey(key: string) {
  if (typeof key !== "string" || !key.trim() || key.length > 16_384)
    throw new Error("请输入有效的 API Key。");
}

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function isDeviceKey(value: unknown): value is CryptoKey {
  if (!value || typeof value !== "object") return false;
  const key = value as CryptoKey;
  return (
    key.type === "secret" &&
    key.extractable === false &&
    key.algorithm?.name === "AES-GCM" &&
    key.usages?.includes("encrypt") &&
    key.usages?.includes("decrypt")
  );
}

async function deviceKey(create: boolean): Promise<CryptoKey | undefined> {
  const existing = await db.settings.get(DEVICE_KEY);
  if (existing) {
    if (!isDeviceKey(existing.value)) throw new Error("invalid device key");
    return existing.value;
  }
  if (!create) return undefined;
  if (!globalThis.crypto?.subtle)
    throw new Error("当前环境无法安全保存 Key，请使用 HTTPS 或 localhost。");
  const generated = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  // Generate outside the transaction; an IndexedDB transaction must not wait on WebCrypto.
  return db.transaction("rw", db.settings, async () => {
    const saved = await db.settings.get(DEVICE_KEY);
    if (saved) {
      if (!isDeviceKey(saved.value)) throw new Error("invalid device key");
      return saved.value;
    }
    await db.settings.put({ key: DEVICE_KEY, value: generated });
    return generated;
  });
}

function current(ref: string, epoch: number, revision: number) {
  return generation === epoch && (revisions.get(ref) ?? 0) === revision;
}

async function decryptDeviceRecord(
  record: CredentialRecord,
  ref: string,
): Promise<string> {
  const device = await deviceKey(false).catch(() => undefined);
  if (
    !device ||
    record.kdfParams?.hash !== "device-key" ||
    record.kdfParams.iterations !== 0 ||
    record.iv.length !== 16 ||
    record.ciphertext.length > 100_000
  )
    throw new Error("invalid encrypted credential");
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decode(record.iv),
      additionalData: encoder.encode(ref),
    },
    device,
    decode(record.ciphertext),
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
}

function requireCurrent(ref: string, epoch: number, revision: number) {
  if (!current(ref, epoch, revision))
    throw new Error("凭据操作已取消，请重新保存。");
}

async function persist(
  ref: string,
  key: string,
  epoch: number,
  revision: number,
) {
  requireCurrent(ref, epoch, revision);
  if (Capacitor.isNativePlatform()) {
    await db.credentials.delete(ref);
    requireCurrent(ref, epoch, revision);
    await nativeCredentials.set({ ref: nativeCredentialRef(ref), value: key });
  } else {
    const device = await deviceKey(true);
    requireCurrent(ref, epoch, revision);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(ref) },
      device!,
      encoder.encode(key),
    );
    requireCurrent(ref, epoch, revision);
    const record: CredentialRecord = {
      id: ref,
      ciphertext: encode(new Uint8Array(ciphertext)),
      salt: "",
      iv: encode(iv),
      kdfParams: { iterations: 0, hash: "device-key" },
      algorithmVersion: 2,
    };
    await db.credentials.put(record);
  }
  requireCurrent(ref, epoch, revision);
  vault.set(ref, key);
  legacyRefs.delete(ref);
  storageErrors.delete(ref);
  changed();
  channel?.postMessage({ type: "changed", ref });
}

export const credentials = {
  has(ref: string): boolean {
    return vault.has(ref) && !storageErrors.has(ref);
  },

  status(ref: string): "ready" | "missing" | "legacy" | "unavailable" {
    if (storageErrors.has(ref)) return "unavailable";
    if (vault.has(ref)) return "ready";
    return legacyRefs.has(ref) ? "legacy" : "missing";
  },

  get(ref: string): string {
    if (storageErrors.has(ref))
      throw new Error("本机凭据读取或存储失败，请在连接设置中重新输入 Key。");
    const key = vault.get(ref);
    if (!key)
      throw new Error(
        legacyRefs.has(ref)
          ? "旧版口令凭据无法自动恢复，请重新输入一次 API Key。"
          : "尚未保存 API Key，请到连接设置中输入。",
      );
    return key;
  },

  async set(ref: string, key: string): Promise<void> {
    validateRef(ref);
    validateKey(key);
    if (clearing) throw new Error("正在替换本地数据，请稍后重新保存 Key。");
    invalidate(ref);
    const epoch = generation;
    const revision = revisions.get(ref)!;
    const previous = pending.get(ref);
    const operation = Promise.resolve(previous)
      .catch(() => undefined)
      .then(() => persist(ref, key.trim(), epoch, revision))
      .catch(() => {
        if (current(ref, epoch, revision)) {
          storageErrors.add(ref);
          vault.delete(ref);
          changed();
        }
        throw new Error(
          current(ref, epoch, revision)
            ? "凭据存储更新失败，请重新输入 Key 后重试。"
            : "凭据操作已取消，请重新保存。",
        );
      });
    pending.set(ref, operation);
    try {
      await operation;
    } finally {
      if (pending.get(ref) === operation) pending.delete(ref);
    }
  },

  async restore(refs?: readonly string[]): Promise<{
    legacyRefs: string[];
    failedRefs: string[];
  }> {
    if (clearing) await clearing;
    const epoch = generation;
    const references =
      refs ?? (await db.ai_connections.toArray()).map((c) => c.apiKeyRef);
    const native = Capacitor.isNativePlatform();
    for (const ref of new Set(references)) {
      validateRef(ref);
      const revision = revisions.get(ref) ?? 0;
      await pending.get(ref)?.catch(() => undefined);
      if (!current(ref, epoch, revision)) continue;
      try {
        const record = await db.credentials.get(ref);
        let value: string | undefined;
        if (native) {
          const scopedRef = nativeCredentialRef(ref);
          try {
            value = (await nativeCredentials.get({ ref: scopedRef })).value;
          } catch {
            // Missing native support is not itself a credential failure.
            value = undefined;
          }
          // The first account after this update inherits bare legacy entries;
          // move them into the account namespace once. New accounts never read
          // another account's bare reference.
          if (!value && (await legacyCredentialFallbackEnabled())) {
            try {
              const legacy = (await nativeCredentials.get({ ref })).value;
              if (legacy) {
                await nativeCredentials.set({ ref: scopedRef, value: legacy });
                value = legacy;
              }
            } catch {
              value = undefined;
            }
          }
          // A device that previously used the web/IndexedDB encryption path may
          // not have a native record yet. Decrypting that same local record is
          // no weaker and avoids forcing the user to re-enter every API key.
          if (!value && record?.algorithmVersion === 2)
            value = await decryptDeviceRecord(record, ref);
        } else if (record?.algorithmVersion === 2) {
          value = await decryptDeviceRecord(record, ref);
        }
        if (!current(ref, epoch, revision)) continue;
        storageErrors.delete(ref);
        legacyRefs.delete(ref);
        if (value) {
          validateKey(value);
          vault.set(ref, value);
        } else {
          vault.delete(ref);
          if (record?.algorithmVersion === 1) legacyRefs.add(ref);
          else if (record) storageErrors.add(ref);
        }
      } catch {
        if (current(ref, epoch, revision)) {
          vault.delete(ref);
          storageErrors.add(ref);
        }
      }
    }
    changed();
    return { legacyRefs: [...legacyRefs], failedRefs: [...storageErrors] };
  },

  async remove(ref: string): Promise<void> {
    validateRef(ref);
    invalidate(ref);
    channel?.postMessage({ type: "remove", ref });
    const epoch = generation;
    const revision = revisions.get(ref)!;
    const previous = pending.get(ref);
    const operation = Promise.resolve(previous)
      .catch(() => undefined)
      .then(async () => {
        if (Capacitor.isNativePlatform()) {
          await nativeCredentials.remove({ ref: nativeCredentialRef(ref) });
          // Also remove a pre-upgrade bare entry for the same reference.
          await nativeCredentials.remove({ ref });
        }
        await db.credentials.delete(ref);
        if (current(ref, epoch, revision)) {
          legacyRefs.delete(ref);
          storageErrors.delete(ref);
        }
      })
      .catch(() => {
        if (current(ref, epoch, revision)) storageErrors.add(ref);
        throw new Error("凭据删除失败，请重试或清空本地数据。");
      });
    pending.set(ref, operation);
    try {
      await operation;
    } finally {
      if (pending.get(ref) === operation) pending.delete(ref);
      changed();
    }
  },

  lock(): void {
    // Internal memory reset for data lifecycle operations; there is no user unlock step.
    invalidate();
    channel?.postMessage({ type: "reset" });
  },

  async clear(refs?: readonly string[]): Promise<void> {
    if (clearing) return clearing;
    invalidate();
    channel?.postMessage({ type: "reset" });
    const operation = (async () => {
      await Promise.allSettled([...pending.values()]);
      try {
        if (Capacitor.isNativePlatform()) {
          if (refs) {
            for (const ref of new Set(refs)) {
              await nativeCredentials.remove({ ref: nativeCredentialRef(ref) });
              // Also remove a pre-upgrade bare entry for the same reference.
              await nativeCredentials.remove({ ref });
            }
          } else {
            await nativeCredentials.clear();
          }
        }
        await db.transaction("rw", db.credentials, db.settings, async () => {
          if (refs) {
            await db.credentials.bulkDelete([...new Set(refs)]);
          } else {
            await db.credentials.clear();
            await db.settings.delete(DEVICE_KEY);
          }
        });
        if (refs) {
          for (const ref of refs) {
            legacyRefs.delete(ref);
            storageErrors.delete(ref);
          }
        } else {
          legacyRefs.clear();
          storageErrors.clear();
        }
      } catch {
        throw new Error("本机凭据清除失败，请重试；旧凭据尚未重新启用。");
      } finally {
        changed();
      }
    })();
    clearing = operation;
    try {
      await operation;
    } finally {
      if (clearing === operation) clearing = undefined;
    }
  },

  async isEncrypted(ref: string): Promise<boolean> {
    await pending.get(ref)?.catch(() => undefined);
    return (
      Boolean(await db.credentials.get(ref)) ||
      (Capacitor.isNativePlatform() && vault.has(ref))
    );
  },

  /** Native task snapshots must carry the same account-scoped reference. */
  nativeRef(ref: string): string {
    return nativeCredentialRef(ref);
  },
};
