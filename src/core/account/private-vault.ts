import { activeAccountId, db, type StellaDatabase } from "../../data/db";
import { repository } from "../../data/repositories";
import { validateRecord } from "../../data/repositories/validation";
import { uid, type AiConnection, type Persona, type PersonaMedia } from "../../data/models";
import { credentials } from "../security/credentials";
import {
  authState,
  authenticatedAccountRequest,
  AuthApiError,
} from "../auth/session";
import { resolveAgentConfiguration } from "../agent/configuration";
import { withRuntimeJob } from "../security/runtime";
import { validatePersonaCover } from "../media/cover";
import { isPersonaMediaLibrary } from "../media/persona-library";

type Kind = "connection" | "persona";
type Payload = Record<string, unknown>;
interface VaultRecord {
  kind: Kind;
  id: string;
  version: number;
  deleted: boolean;
  data: Payload | null;
  updatedAt: string;
}
interface Baseline {
  version: number;
  hash: string | null;
}
type Scope = ReturnType<typeof captureAccount>;
const META_PREFIX = "cloud:vault:v1:";
const queues = new Map<string, Promise<unknown>>();

function captureAccount() {
  return authState.status === "authenticated" && authState.user?.id
    ? { id: authState.user.id, token: authState.accessToken }
    : undefined;
}
function assertAccount(scope: Scope) {
  const now = captureAccount();
  if (
    scope?.id !== now?.id ||
    scope?.token !== now?.token ||
    (scope ? activeAccountId() !== scope.id : activeAccountId() !== undefined)
  )
    throw new AuthApiError(
      "账号已切换，请在当前账号重新操作。",
      "SESSION_CHANGED",
    );
}
async function serialized<T>(
  scope: Scope,
  action: () => Promise<T>,
): Promise<T> {
  const queueId = scope?.id ?? "anonymous";
  const previous = queues.get(queueId);
  const operation = Promise.resolve(previous)
    .catch(() => {})
    .then(async () => {
      assertAccount(scope);
      return action();
    });
  queues.set(queueId, operation);
  try {
    return await operation;
  } finally {
    if (queues.get(queueId) === operation) queues.delete(queueId);
  }
}
function identifier(id: string) {
  if (
    !id ||
    Array.from(id).length > 200 ||
    id === "." ||
    id === ".." ||
    /[\s\p{Z}\p{Cc}\p{Cf}\p{Cs}/\\%?#]/u.test(id)
  )
    throw new AuthApiError("同步资料的标识无效。", "VALIDATION");
  return encodeURIComponent(id);
}
const metaKey = (kind: Kind, id: string) =>
  `${META_PREFIX}${kind}:${identifier(id)}`;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Payload;
    return `{${Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
async function fingerprint(value: Payload, kind: Kind): Promise<string> {
  // Do not leave an offline guess-check hash of the API key in IndexedDB.
  const comparable = { ...value };
  if (kind === "connection") delete comparable.apiKey;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical(comparable)),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
async function baseline(kind: Kind, id: string): Promise<Baseline | undefined> {
  const value = (await db.settings.get(metaKey(kind, id)))?.value as
    Baseline | undefined;
  return value &&
    Number.isSafeInteger(value.version) &&
    value.version > 0 &&
    (value.hash === null || typeof value.hash === "string")
    ? value
    : undefined;
}
async function remember(
  scope: Scope,
  record: VaultRecord,
  hash: string | null,
) {
  assertAccount(scope);
  await db.settings.put({
    key: metaKey(record.kind, record.id),
    value: { version: record.version, hash },
  });
}
function personaPayload(persona: Persona): Payload {
  return { ...validateRecord<Persona>("personas", persona, false) };
}
function connectionPayload(
  connection: AiConnection,
  suppliedKey?: string,
  requireReadableKey = false,
): Payload {
  const safe = validateRecord<AiConnection>("connections", connection, false);
  const { apiKeyRef, ...data } = safe;
  let key = suppliedKey?.trim();
  if (!key && credentials.has(apiKeyRef)) key = credentials.get(apiKeyRef);
  if (
    requireReadableKey &&
    !key &&
    ["legacy", "unavailable"].includes(credentials.status(apiKeyRef))
  )
    throw new AuthApiError(
      "本机 Key 无法读取，请重新填写后同步，云端 Key 尚未改动。",
      "CREDENTIAL_UNAVAILABLE",
    );
  if (key && (key.length > 16_384 || /[\r\n\0]/.test(key)))
    throw new AuthApiError("API Key 格式无效。", "VALIDATION");
  return { ...data, ...(key ? { apiKey: key } : {}) };
}
function validateRecordEnvelope(value: unknown): VaultRecord {
  if (!value || typeof value !== "object") throw invalidResponse();
  const item = value as VaultRecord;
  if (
    !["connection", "persona"].includes(item.kind) ||
    typeof item.id !== "string" ||
    !Number.isSafeInteger(item.version) ||
    item.version <= 0 ||
    typeof item.deleted !== "boolean" ||
    typeof item.updatedAt !== "string"
  )
    throw invalidResponse();
  identifier(item.id);
  if (item.deleted) {
    if (item.data !== null) throw invalidResponse();
    return item;
  }
  if (
    !item.data ||
    typeof item.data !== "object" ||
    Array.isArray(item.data) ||
    item.data.id !== item.id
  )
    throw invalidResponse();
  const data = item.data;
  if (item.kind === "persona") personaPayload(data as unknown as Persona);
  else {
    if (Object.hasOwn(data, "apiKeyRef")) throw invalidResponse();
    const { apiKey, ...configuration } = data;
    if (
      apiKey !== undefined &&
      (typeof apiKey !== "string" ||
        apiKey.length > 16_384 ||
        /[\r\n\0]/.test(apiKey))
    )
      throw invalidResponse();
    validateRecord<AiConnection>(
      "connections",
      { ...configuration, apiKeyRef: "validation-only" },
      false,
    );
  }
  return item;
}
const invalidResponse = () =>
  new AuthApiError("云端资料格式无效，未覆盖本机数据。", "INVALID_RESPONSE");
async function listRemote(scope: Scope): Promise<VaultRecord[]> {
  const response = await authenticatedAccountRequest<VaultRecord[]>(
    "/me/vault",
    { method: "GET" },
  );
  assertAccount(scope);
  if (!Array.isArray(response.data) || response.data.length > 5000)
    throw invalidResponse();
  const records = response.data.map(validateRecordEnvelope);
  if (
    new Set(records.map((item) => metaKey(item.kind, item.id))).size !==
    records.length
  )
    throw invalidResponse();
  return records;
}
async function writeRemote(
  scope: Scope,
  kind: Kind,
  id: string,
  version: number,
  data: Payload | null,
) {
  assertAccount(scope);
  const path = `/me/vault/${kind}/${identifier(id)}`;
  const response = await authenticatedAccountRequest<VaultRecord>(
    data ? path : `${path}?version=${version}`,
    data
      ? { method: "PUT", body: JSON.stringify({ version, data }) }
      : { method: "DELETE" },
  );
  assertAccount(scope);
  const result = validateRecordEnvelope(response.data);
  if (
    result.id !== id ||
    result.kind !== kind ||
    result.deleted !== !data ||
    result.version <= version
  )
    throw invalidResponse();
  return result;
}
async function localData(kind: Kind, id: string): Promise<Payload | undefined> {
  if (kind === "persona") {
    const item = await db.personas.get(id);
    return item ? personaPayload(item) : undefined;
  }
  const item = await db.ai_connections.get(id);
  return item ? connectionPayload(item) : undefined;
}
async function applyLocal(scope: Scope, record: VaultRecord) {
  assertAccount(scope);
  if (record.deleted) {
    if (record.kind === "persona") await repository.deletePersona(record.id);
    else await repository.deleteConnection(record.id);
  } else if (record.kind === "persona") {
    await repository.savePersona(record.data as unknown as Persona);
  } else {
    const { apiKey, ...configuration } = record.data!;
    const existing = await db.ai_connections.get(record.id);
    assertAccount(scope);
    // A remote reference can never select another locally stored credential.
    const connection = validateRecord<AiConnection>(
      "connections",
      {
        ...configuration,
        apiKeyRef: existing?.apiKeyRef ?? uid(),
      },
      false,
    );
    await repository.saveConnection(connection);
    assertAccount(scope);
    if (typeof apiKey === "string" && apiKey)
      await credentials.set(connection.apiKeyRef, apiKey);
    else if (credentials.has(connection.apiKeyRef))
      await credentials.remove(connection.apiKeyRef);
  }
  assertAccount(scope);
}

/** Saves metadata only after the local commit; a partial save stays a conflict. */
async function persistPersona(
  scope: Scope,
  persona: Persona,
  data = personaPayload(persona),
) {
  let record: VaultRecord | undefined;
  if (scope)
    record = await writeRemote(
      scope,
      "persona",
      persona.id,
      (await baseline("persona", persona.id))?.version ?? 0,
      data,
    );
  assertAccount(scope);
  await repository.savePersona(persona);
  if (record) await remember(scope, record, await fingerprint(data, "persona"));
}
export async function saveCloudPersona(persona: Persona): Promise<void> {
  const scope = captureAccount();
  const data = personaPayload(persona);
  await serialized(scope, () => persistPersona(scope, persona, data));
}

/** Cover edits never submit a stale profile/editor draft or recreate a deleted row. */
export function saveCloudPersonaCover(
  id: string,
  cover: string,
  isCurrent: () => boolean = () => true,
): Promise<Persona> {
  if (!validatePersonaCover(cover))
    return Promise.reject(
      new AuthApiError("伙伴封面格式无效或超过大小限制。", "VALIDATION"),
    );
  return saveCloudPersonaFields(id, () => ({ cover }), isCurrent);
}

export function saveCloudPersonaMediaLibrary(
  id: string,
  kind: PersonaMedia["kind"],
  items: readonly PersonaMedia[],
  isCurrent: () => boolean = () => true,
): Promise<Persona> {
  const draft = items.map((item) => ({ ...item }));
  if (!isPersonaMediaLibrary(draft) || draft.some((item) => item.kind !== kind))
    return Promise.reject(new AuthApiError("素材格式无效或超过大小限制。", "VALIDATION"));
  return saveCloudPersonaFields(id, (current) => {
    const mediaLibrary = [
      ...(current.mediaLibrary ?? []).filter((item) => item.kind !== kind),
      ...draft,
    ];
    if (!isPersonaMediaLibrary(mediaLibrary))
      throw new AuthApiError("图片与表情合计最多 100 项，总大小不能超过 18.75 MiB，请移除部分素材。", "VALIDATION");
    const agent = resolveAgentConfiguration(current.agent);
    return {
      mediaLibrary,
      ...(agent.enabled && !agent.mediaExplicitlyDisabled && draft.length
        ? { agent: { ...agent, tools: [...new Set([...agent.tools, "send_media"])] } }
        : {}),
    };
  }, isCurrent);
}

function saveCloudPersonaFields(
  id: string,
  patch: (current: Persona) => Partial<Persona>,
  isCurrent: () => boolean,
): Promise<Persona> {
  const scope = captureAccount();
  const database = db.settings.db as StellaDatabase;
  const assertScope = () => {
    assertAccount(scope);
    if (db.settings.db !== database)
      throw new AuthApiError(
        "资料已切换，请重新打开伙伴主页。",
        "SESSION_CHANGED",
      );
  };
  return serialized(scope, () =>
    withRuntimeJob("memory", id, async () => {
      assertScope();
      if (!isCurrent())
        throw new AuthApiError(
          "主页已切换，请重新选择封面。",
          "SESSION_CHANGED",
        );
      const current = await database.personas.get(id);
      assertScope();
      if (!current)
        throw new AuthApiError("此伙伴已被删除，无法保存封面。", "NOT_FOUND");
      const updatedAt = Math.max(Date.now(), current.updatedAt + 1);
      const fields = patch(current);
      const data = personaPayload({ ...current, ...fields, updatedAt });
      const version = (await baseline("persona", id))?.version ?? 0;
      assertScope();
      if (!isCurrent())
        throw new AuthApiError(
          "主页已切换，请重新选择封面。",
          "SESSION_CHANGED",
        );
      let record: VaultRecord | undefined;
      if (scope)
        record = await writeRemote(scope, "persona", id, version, data);
      const hash = record ? await fingerprint(data, "persona") : undefined;
      assertScope();
      // Once Save has sent the request, finish that partner's authorized edit.
      // Route changes only invalidate the view; account changes invalidate writes.
      const saved = await database.transaction(
        "rw",
        database.personas,
        database.settings,
        async () => {
          assertScope();
          const latest = await database.personas.get(id);
          assertScope();
          if (!latest || latest.createdAt !== current.createdAt)
            throw new AuthApiError(
              "此伙伴已被删除或替换，封面未写入。",
              "NOT_FOUND",
            );
          const saved = validateRecord<Persona>(
            "personas",
            {
              ...latest,
              ...fields,
              updatedAt: Math.max(updatedAt, latest.updatedAt + 1),
            },
            false,
          );
          // update, rather than put, cannot resurrect a deleted partner.
          await database.personas.update(id, {
            ...fields,
            updatedAt: saved.updatedAt,
          });
          assertScope();
          if (record)
            await database.settings.put({
              key: metaKey("persona", id),
              value: { version: record.version, hash },
            });
          assertScope();
          return saved;
        },
      );
      assertScope();
      if (typeof window !== "undefined")
        window.dispatchEvent(new Event("stellatalk:changed"));
      return saved;
    }),
  );
}

/** Read only after earlier cloud writes/syncs finish; never save an editor draft. */
export function saveCloudPersonaMcpSelection(
  id: string,
  selected: readonly string[],
): Promise<Persona> {
  if (
    !Array.isArray(selected) ||
    selected.some((tool) => !/^mcp:[a-zA-Z0-9_-]{1,100}$/.test(tool))
  )
    return Promise.reject(new AuthApiError("MCP 选择无效。", "VALIDATION"));
  const tools = [...new Set(selected)];
  const scope = captureAccount();
  return serialized(scope, () =>
    withRuntimeJob("memory", id, async () => {
      assertAccount(scope);
      const current = await db.personas.get(id);
      assertAccount(scope);
      if (!current)
        throw new AuthApiError(
          "此伙伴已被删除，无法保存 MCP 选择。",
          "NOT_FOUND",
        );
      const agent = resolveAgentConfiguration(current.agent);
      const persona: Persona = {
        ...current,
        agent: {
          ...agent,
          ...(tools.length ? { enabled: true, explicitlyDisabled: false } : {}),
          tools: [
            ...agent.tools.filter((tool) => !tool.startsWith("mcp:")),
            ...tools,
          ],
        },
        updatedAt: Date.now(),
      };
      await persistPersona(scope, persona);
      return persona;
    }),
  );
}
export async function saveCloudConnection(
  connection: AiConnection,
  key?: string,
): Promise<void> {
  const scope = captureAccount();
  await serialized(scope, async () => {
    const data = connectionPayload(connection, key, true);
    let record: VaultRecord | undefined;
    if (scope) {
      const base = await baseline("connection", connection.id);
      // A temporarily missing local key must not erase a saved server credential.
      if (!data.apiKey && base) {
        const remote = (await listRemote(scope)).find(
          (item) => item.kind === "connection" && item.id === connection.id,
        );
        if (remote?.data?.apiKey) data.apiKey = remote.data.apiKey;
      }
      record = await writeRemote(
        scope,
        "connection",
        connection.id,
        base?.version ?? 0,
        data,
      );
    }
    assertAccount(scope);
    await repository.saveConnection(connection);
    assertAccount(scope);
    if (typeof data.apiKey === "string")
      await credentials.set(connection.apiKeyRef, data.apiKey);
    if (record)
      await remember(scope, record, await fingerprint(data, "connection"));
  });
}
async function deleteCloudRecord(kind: Kind, id: string) {
  const scope = captureAccount();
  await serialized(scope, async () => {
    if (kind === "connection") await repository.assertConnectionDeletable(id);
    let record: VaultRecord | undefined;
    if (scope)
      record = await writeRemote(
        scope,
        kind,
        id,
        (await baseline(kind, id))?.version ?? 0,
        null,
      );
    assertAccount(scope);
    if (kind === "persona") await repository.deletePersona(id);
    else await repository.deleteConnection(id);
    if (record) await remember(scope, record, null);
  });
}
export const deleteCloudPersona = (id: string) =>
  deleteCloudRecord("persona", id);
export const deleteCloudConnection = (id: string) =>
  deleteCloudRecord("connection", id);

async function sync(preference?: "local" | "cloud") {
  const scope = captureAccount();
  if (!scope) return;
  await serialized(scope, async () => {
    const records = await listRemote(scope);
    const remote = new Map(
      records.map((item) => [metaKey(item.kind, item.id), item]),
    );
    const local = [
      ...(await db.ai_connections.toArray()).map((item) => ({
        kind: "connection" as const,
        id: item.id,
      })),
      ...(await db.personas.toArray()).map((item) => ({
        kind: "persona" as const,
        id: item.id,
      })),
    ];
    assertAccount(scope);
    const all = new Map(
      [...local, ...records].map((item) => [metaKey(item.kind, item.id), item]),
    );
    const rank = (item: { kind: Kind; id: string }) => {
      const deleted = remote.get(metaKey(item.kind, item.id))?.deleted;
      return deleted
        ? item.kind === "persona"
          ? 2
          : 3
        : item.kind === "connection"
          ? 0
          : 1;
    };
    let conflicts = 0;
    for (const item of [...all.values()].sort((a, b) => rank(a) - rank(b))) {
      assertAccount(scope);
      const cloud = remote.get(metaKey(item.kind, item.id));
      const base = await baseline(item.kind, item.id);
      const data = await localData(item.kind, item.id);
      assertAccount(scope);
      if (
        item.kind === "connection" &&
        data &&
        !data.apiKey &&
        cloud?.data?.apiKey
      )
        data.apiKey = cloud.data.apiKey;
      const hash = data ? await fingerprint(data, item.kind) : null;
      const cloudHash = cloud?.data
        ? await fingerprint(cloud.data, item.kind)
        : null;
      if (cloud && hash === cloudHash && base?.version === cloud.version) {
        await remember(scope, cloud, hash);
        continue;
      }
      // Missing local rows (including a local-only reset) restore from the server.
      // Only an explicit delete operation can create a cloud tombstone.
      const dirty = !!data && (!base || hash !== base.hash);
      const diverged =
        !!data && (cloud ? !base || cloud.version !== base.version : !!base);
      const resurrectionConflict = Boolean(cloud?.deleted && data);
      const conflict = (dirty && diverged) || resurrectionConflict;
      if (conflict && !preference) {
        conflicts++;
        continue;
      }
      if (
        cloud &&
        (!data ||
          (!dirty && cloud.version !== base?.version) ||
          (conflict && preference === "cloud"))
      ) {
        try {
          await applyLocal(scope, cloud);
        } catch (error) {
          if (cloud.deleted && !(error instanceof AuthApiError)) {
            conflicts++;
            continue;
          }
          throw error;
        }
        await remember(scope, cloud, cloudHash);
      } else if (data) {
        const saved = await writeRemote(
          scope,
          item.kind,
          item.id,
          cloud?.version ?? 0,
          data,
        );
        await remember(scope, saved, hash);
      }
    }
    if (conflicts)
      throw new AuthApiError(
        `${conflicts} 项资料存在版本冲突，已保留两端内容。请选择使用云端或本机版本；删除前需解除本机引用。`,
        "VAULT_CONFLICT",
      );
  });
}
export const synchronizePrivateVault = () => sync();
export const resolvePrivateVaultConflict = (preference: "local" | "cloud") =>
  sync(preference);
