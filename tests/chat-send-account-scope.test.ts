import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import {
  activateAccountDatabase,
  deactivateAccountDatabase,
  db,
  type StellaDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import { cancelAll, sendMessage } from "../src/core/network/chat";
import { isMediaRetained } from "../src/core/media/attachments";
import type { AiConnection, Conversation, Persona } from "../src/data/models";

const session = vi.hoisted(() => ({
  status: "authenticated",
  accessToken: "token-a",
  user: { id: "account-a" },
}));
vi.mock("../src/core/auth/session", () => ({ authState: session }));
vi.mock("../src/core/moments/chat-context", () => ({
  loadMomentChatContext: vi.fn(async () => ""),
}));
vi.mock("../src/core/platform/background", () => ({
  prepareChatBackground: vi.fn(async () => {}),
}));

const connection: AiConnection = {
  id: "shared-connection",
  providerType: "openai",
  displayName: "账号隔离测试",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "shared-key",
  defaultModel: "test-model",
  enabled: true,
  supportsImages: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona: Persona = {
  id: "shared-persona",
  name: "伙伴",
  avatar: "测",
  description: "",
  systemPrompt: "简短回复。",
  connectionId: connection.id,
  model: "test-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const conversation: Conversation = {
  id: "shared-chat",
  kind: "private",
  title: "同一备份会话",
  personaId: persona.id,
  createdAt: 1,
  lastMessageAt: 1,
};
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const databases = new Set<StellaDatabase>();
const pending: Promise<void>[] = [];
const releaseGates: (() => void)[] = [];
let accountA: string;
let accountB: string;
let databaseA: StellaDatabase;
let databaseB: StellaDatabase;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  releaseGates.push(resolve);
  return { resolve, promise };
}
async function selectAccount(accountId: string) {
  await activateAccountDatabase(accountId);
  session.user = { id: accountId };
  session.accessToken = `token-${accountId}`;
  const database = db.messages.db as StellaDatabase;
  databases.add(database);
  return database;
}
async function seed(accountId: string) {
  const database = await selectAccount(accountId);
  await repository.initialize();
  await repository.saveConnection({ ...connection });
  await repository.savePersona({ ...persona });
  await repository.createConversation({ ...conversation });
  return database;
}
async function attachment() {
  return repository.saveMedia(
    new Blob(
      [Uint8Array.from(atob(PNG), (character) => character.charCodeAt(0))],
      { type: "image/png" },
    ),
    { kind: "image", name: "同 ID 图片.png", width: 1, height: 1 },
  );
}
function track(result: Promise<void>) {
  pending.push(result);
  return result.then(
    () => undefined,
    (error: unknown) => error,
  );
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Blob", NodeBlob);
  cancelAll();
  credentials.lock();
  const suffix = crypto.randomUUID();
  accountA = `chat-media-a-${suffix}`;
  accountB = `chat-media-b-${suffix}`;
  localStorage.setItem(
    "stellatalk:db:legacy-claim:v1",
    "chat-media-scope-test",
  );
  databaseA = await seed(accountA);
  databaseB = await seed(accountB);
  await selectAccount(accountA);
  await credentials.set(connection.apiKeyRef, "test-private-key");
});
afterEach(async () => {
  for (const release of releaseGates.splice(0)) release();
  cancelAll();
  await Promise.allSettled(pending.splice(0));
  vi.restoreAllMocks();
  credentials.lock();
  deactivateAccountDatabase();
  for (const database of databases) await database.delete();
  databases.clear();
  localStorage.removeItem("stellatalk:db:legacy-claim:v1");
  vi.unstubAllGlobals();
});

describe("未完成的聊天发送跨账号清理", () => {
  it("A 图片发送还未接受就切到 B，迟到的 finally 只清 A 同 ID 图片", async () => {
    const image = await attachment();
    const original = (await databaseA.media.get(image.id))!;
    await databaseB.media.put({ ...original });
    const gate = deferred();
    const entered = vi.fn();
    const getSettings = repository.getSettings.bind(repository);
    vi.spyOn(repository, "getSettings").mockImplementationOnce(async () => {
      const settings = await getSettings();
      entered();
      await gate.promise;
      return settings;
    });
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const accepted = vi.fn();
    const result = track(
      sendMessage(conversation, "A 私有图片", {
        attachments: [image],
        onAccepted: accepted,
      }),
    );
    await vi.waitFor(() => expect(entered).toHaveBeenCalledOnce());
    expect(isMediaRetained(image.id)).toBe(true);
    await selectAccount(accountB);
    gate.resolve();
    expect(await result).toMatchObject({ code: "CANCELLED" });
    expect(accepted).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(isMediaRetained(image.id)).toBe(false);
    expect(await databaseA.media.get(image.id)).toBeUndefined();
    expect(await databaseB.media.get(image.id)).toBeDefined();
    expect(await databaseA.messages.count()).toBe(0);
    expect(await databaseB.messages.count()).toBe(0);
  });

  it("A 关闭历史记录的图片生成中切到 B，cancelAll 不清除 B 同 ID 图片", async () => {
    await repository.setSettings({ historyEnabled: false });
    const image = await attachment();
    await databaseB.media.put({ ...(await databaseA.media.get(image.id))! });
    const started = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: unknown, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const abort = () =>
              reject(new DOMException("Aborted", "AbortError"));
            if (init.signal?.aborted) abort();
            else init.signal?.addEventListener("abort", abort, { once: true });
            started();
          }),
      ),
    );
    const result = track(
      sendMessage(conversation, "A 会话内图片", {
        attachments: [image],
      }),
    );
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(isMediaRetained(image.id)).toBe(true);
    await selectAccount(accountB);
    cancelAll();
    await result;
    await vi.waitFor(async () => {
      expect(isMediaRetained(image.id)).toBe(false);
      expect(await databaseA.media.get(image.id)).toBeUndefined();
    });
    expect(await databaseB.media.get(image.id)).toBeDefined();
    expect(await databaseB.messages.count()).toBe(0);
  });
});
