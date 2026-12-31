import type { AccountUser } from "./session";
import type { AppSettings } from "../../data/models";
import { db } from "../../data/db";

export const ACCOUNT_PROFILE_FIELDS = [
  "userName",
  "userAvatar",
  "userSignature",
  "userCover",
] as const;

export type AccountProfileSettings = Pick<
  AppSettings,
  (typeof ACCOUNT_PROFILE_FIELDS)[number]
>;

export function accountProfileSettings(
  user: AccountUser,
): AccountProfileSettings {
  return {
    userName: user.displayName || user.username,
    userAvatar: user.avatar ?? "",
    userSignature: user.bio ?? "",
    userCover: user.cover ?? "",
  };
}

/** Cloud profiles never overwrite another account's global local preferences. */
export async function cacheAccountProfile(user: AccountUser): Promise<void> {
  await db.settings.put({
    key: `account:profile:${user.id}`,
    value: accountProfileSettings(user),
  });
}

/** Read only after the workspace has selected this account's database. */
export async function readCachedAccountProfile(
  accountId: string,
): Promise<AccountProfileSettings | undefined> {
  const value = (await db.settings.get(`account:profile:${accountId}`))?.value;
  const profile = value as Record<string, unknown> | undefined;
  if (
    !profile ||
    typeof value !== "object" ||
    !ACCOUNT_PROFILE_FIELDS.every((field) => typeof profile[field] === "string")
  )
    return;
  return Object.fromEntries(
    ACCOUNT_PROFILE_FIELDS.map((field) => [field, profile[field]]),
  ) as AccountProfileSettings;
}
