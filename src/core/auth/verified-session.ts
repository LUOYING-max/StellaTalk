import { Capacitor } from "@capacitor/core";
import { nativeCredentials } from "../platform/secure-credentials";
import { ACCOUNT_API_ROOT } from "./endpoint";
import type { AccountUser } from "./session";

const REF = "account:session:verified:v1";
const WEB_KEY = "stellatalk:auth:verified:v1";
const MAX_AGE = 24 * 60 * 60_000;
const FALLBACK_AGE = 5 * 60_000;
type Identity = Omit<AccountUser, "avatar" | "cover" | "bio">;
export interface VerifiedSession {
  version: 1;
  endpoint: string;
  tokenHash: string;
  verifiedAt: number;
  expiresAt: number;
  credentialExpiresAt?: number;
  user: Identity;
}

async function tokenHash(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
function validUser(user: Identity | undefined): user is Identity {
  if (
    !user ||
    typeof user !== "object" ||
    typeof user.emailVerified !== "boolean"
  )
    return false;
  return (
    [
      "id",
      "username",
      "displayName",
      "email",
      "locale",
      "timeZone",
      "createdAt",
      "updatedAt",
    ].every((field) => {
      const value = user[field as keyof Identity];
      return typeof value === "string" && value.length <= 300;
    }) &&
    !!user.id &&
    !/[\s/\\\p{Cc}]/u.test(user.id)
  );
}

/** Identity only: no extra plaintext token, profile media, or business data. */
export async function storeVerifiedSession(
  token: string,
  user: AccountUser,
  expiresAt?: number,
) {
  try {
    const now = Date.now();
    const identity: Identity = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      emailVerified: user.emailVerified,
      locale: user.locale,
      timeZone: user.timeZone,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
    if (!validUser(identity)) return;
    const value: VerifiedSession = {
      version: 1,
      endpoint: ACCOUNT_API_ROOT,
      tokenHash: await tokenHash(token),
      verifiedAt: now,
      expiresAt: Math.min(expiresAt ?? now + FALLBACK_AGE, now + MAX_AGE),
      ...(expiresAt === undefined ? {} : { credentialExpiresAt: expiresAt }),
      user: identity,
    };
    if (!Number.isFinite(value.expiresAt) || value.expiresAt <= now) return;
    const serialized = JSON.stringify(value);
    if (Capacitor.isNativePlatform())
      await nativeCredentials.set({ ref: REF, value: serialized });
    else sessionStorage.setItem(WEB_KEY, serialized);
  } catch {
    // Validation on the server remains available when caching is unsupported.
  }
}
export async function readVerifiedSession(
  token: string,
  allowStale = false,
): Promise<VerifiedSession | undefined> {
  try {
    const [serialized, hash] = await Promise.all([
      Capacitor.isNativePlatform()
        ? nativeCredentials.get({ ref: REF }).then((record) => record.value)
        : Promise.resolve(sessionStorage.getItem(WEB_KEY)),
      tokenHash(token),
    ]);
    if (!serialized || serialized.length > 6000) return;
    const value = JSON.parse(serialized) as VerifiedSession;
    const now = Date.now();
    if (
      value.version !== 1 ||
      value.endpoint !== ACCOUNT_API_ROOT ||
      value.tokenHash !== hash ||
      !Number.isFinite(value.verifiedAt) ||
      value.verifiedAt > now ||
      !Number.isFinite(value.expiresAt) ||
      (!allowStale && value.expiresAt <= now) ||
      value.expiresAt <= value.verifiedAt ||
      value.expiresAt - value.verifiedAt > MAX_AGE ||
      (value.credentialExpiresAt !== undefined &&
        (!Number.isFinite(value.credentialExpiresAt) ||
          value.credentialExpiresAt < value.expiresAt)) ||
      !validUser(value.user)
    )
      return;
    return value;
  } catch {
    return;
  }
}
export async function clearVerifiedSession() {
  try {
    if (Capacitor.isNativePlatform())
      await nativeCredentials.remove({ ref: REF });
    else sessionStorage.removeItem(WEB_KEY);
  } catch {
    // A missing token also makes any leftover identity record unusable.
  }
}
