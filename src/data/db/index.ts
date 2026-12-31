import Dexie, { type Table } from "dexie";
import type { MomentFeedRecord } from "../../core/moments/feed-cache";
import type { BuiltinMediaCacheRecord } from "../../core/media/local-cache";
import type {
  AiConnection,
  CredentialRecord,
  Persona,
  Conversation,
  Space,
  SpaceMember,
  Message,
  Schedule,
  ScheduleRun,
  Setting,
  MediaRecord,
  Sticker,
} from "../models";

export class StellaDatabase extends Dexie {
  ai_connections!: Table<AiConnection, string>;
  credentials!: Table<CredentialRecord, string>;
  personas!: Table<Persona, string>;
  conversations!: Table<Conversation, string>;
  spaces!: Table<Space, string>;
  space_members!: Table<SpaceMember, [string, string]>;
  messages!: Table<Message, string>;
  schedule_runs!: Table<ScheduleRun, string>;
  schedules!: Table<Schedule, string>;
  settings!: Table<Setting, string>;
  media!: Table<MediaRecord, string>;
  stickers!: Table<Sticker, string>;
  moment_feeds!: Table<MomentFeedRecord, string>;
  builtin_media_cache!: Table<BuiltinMediaCacheRecord, string>;

  constructor(name = "stellatalk") {
    super(name);
    this.version(1).stores({
      ai_connections: "id",
      credentials: "id",
      personas: "id, connectionId",
      conversations: "id, lastMessageAt",
      spaces: "id",
      space_members: "[spaceId+personaId], spaceId",
      messages: "id, [conversationId+createdAt]",
      schedules: "id, nextRunAt",
      schedule_runs: "id, &[scheduleId+scheduledFor]",
      settings: "key",
    });
    this.version(2)
      .stores({
        conversations: "id, lastMessageAt, personaId, spaceId",
        space_members: "[spaceId+personaId], spaceId, personaId",
        messages:
          "id, [conversationId+createdAt], conversationId, senderPersonaId, status",
        schedules: "id, nextRunAt, [targetType+targetId]",
        schedule_runs:
          "id, &[scheduleId+scheduledFor], scheduleId, conversationId, status, leaseExpiresAt",
      })
      .upgrade(async (transaction) => {
        // 为旧版会话补充可排序的最近活动时间。
        await transaction
          .table("conversations")
          .toCollection()
          .modify((conversation) => {
            if (!Number.isFinite(conversation.lastMessageAt))
              conversation.lastMessageAt = conversation.createdAt;
          });
      });
    this.version(3).stores({
      messages:
        "id, [conversationId+createdAt], [conversationId+createdAt+id], conversationId, senderPersonaId, status",
    });
    this.version(4).stores({
      media: "id, sha256, createdAt, mimeType",
      stickers: "id, mediaId, createdAt, lastUsedAt",
    });
    this.version(5).stores({ moment_feeds: "key" });
    this.version(6).stores({ builtin_media_cache: "key, kind, updatedAt" });
  }
}

const LEGACY_DB_NAME = "stellatalk";
const ACCOUNT_DB_PREFIX = "stellatalk-account-";
const LEGACY_CLAIM_KEY = "stellatalk:db:legacy-claim:v1";
export const LEGACY_ACCOUNT_MARKER = "legacy:account:v1";
export const LEGACY_CREDENTIAL_MARKER = "legacy:credentials:v1";

let activeName = LEGACY_DB_NAME;
let activeAccount: string | undefined;
const instances = new Map<string, StellaDatabase>();

function instanceFor(name: string): StellaDatabase {
  let database = instances.get(name);
  if (!database) {
    database = new StellaDatabase(name);
    instances.set(name, database);
  }
  return database;
}

export function activeAccountId(): string | undefined {
  return activeAccount;
}

export function isAccountDatabaseActive(): boolean {
  return Boolean(activeAccount) && activeName !== LEGACY_DB_NAME;
}

function claimedLegacyName(): string | null {
  try {
    return localStorage.getItem(LEGACY_CLAIM_KEY);
  } catch {
    return null;
  }
}

function rememberLegacyClaim(name: string): void {
  try {
    localStorage.setItem(LEGACY_CLAIM_KEY, name);
  } catch {
    // The target database marker still prevents a repeat copy for this account.
  }
}

/**
 * First login after this change inherits the pre-account local workspace.
 * Later accounts get a separate database, so chats, personas, schedules and
 * encrypted credentials never cross accounts on the same device.
 */
async function importLegacyDatabase(targetName: string): Promise<void> {
  const target = instanceFor(targetName);
  await target.open();
  if (
    (await target.settings.get(LEGACY_ACCOUNT_MARKER))?.value ||
    claimedLegacyName()
  )
    return;

  const legacy = instanceFor(LEGACY_DB_NAME);
  await legacy.open();
  const legacyTables = legacy.tables;
  const rows = await Promise.all(legacyTables.map((table) => table.toArray()));
  const hasData = rows.some((items) => items.length > 0);

  await target.transaction("rw", target.tables, async () => {
    if (
      (await target.settings.get(LEGACY_ACCOUNT_MARKER))?.value ||
      claimedLegacyName()
    )
      return;
    for (const [index, table] of legacyTables.entries()) {
      if (!rows[index]!.length) continue;
      await target.table(table.name).bulkPut(rows[index]!);
    }
    await target.settings.bulkPut([
      { key: LEGACY_ACCOUNT_MARKER, value: true },
      { key: LEGACY_CREDENTIAL_MARKER, value: true },
    ]);
  });
  rememberLegacyClaim(targetName);

  if (hasData) {
    // Another open tab can block deleteDatabase indefinitely. The claim above
    // already prevents a second copy, so activation must not wait forever.
    const deletion = legacy
      .delete()
      .then(() => instances.delete(LEGACY_DB_NAME))
      .catch(() => undefined);
    await Promise.race([
      deletion,
      new Promise<void>((resolve) => setTimeout(resolve, 1200)),
    ]);
  }
}

/** Resolve and select the database for the signed-in account. */
export async function activateAccountDatabase(
  accountId?: string,
): Promise<void> {
  if (!accountId) {
    activeAccount = undefined;
    activeName = LEGACY_DB_NAME;
    return;
  }
  if (activeAccount === accountId) return;
  const name = `${ACCOUNT_DB_PREFIX}${encodeURIComponent(accountId)}`;
  await importLegacyDatabase(name);
  activeAccount = accountId;
  activeName = name;
}

export function deactivateAccountDatabase(): void {
  activeAccount = undefined;
  activeName = LEGACY_DB_NAME;
}

/** Native task credentials are namespaced by account; legacy accounts may
 * still have their one-time bare entries migrated on first use. */
export async function legacyCredentialFallbackEnabled(): Promise<boolean> {
  return Boolean((await db.settings.get(LEGACY_CREDENTIAL_MARKER))?.value);
}

export async function mayImportLegacyLocalStorage(): Promise<boolean> {
  if (!isAccountDatabaseActive()) return true;
  return Boolean((await db.settings.get(LEGACY_ACCOUNT_MARKER))?.value);
}

function activeDatabase(): StellaDatabase {
  return instanceFor(activeName);
}

/**
 * All existing modules import this proxy. It resolves the active account's
 * database at call time, so switching accounts does not require rewriting the
 * repository or view code.
 */
export const db = new Proxy({} as StellaDatabase, {
  get(_target, property) {
    const database = activeDatabase();
    const value = Reflect.get(database, property, database);
    return typeof value === "function" ? value.bind(database) : value;
  },
  set(_target, property, value) {
    return Reflect.set(activeDatabase(), property, value);
  },
}) as StellaDatabase;

export { LEGACY_DB_NAME };
