import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
  StellaDatabase,
} from "../src/data/db";
import type { AiConnection, Persona } from "../src/data/models";
import { credentials } from "../src/core/security/credentials";
import { resolveAgentConfiguration } from "../src/core/agent/configuration";
import {
  CONVERSATION_PET_MEDIA_PACK_ID,
  personaMediaPackChoice,
  personaMediaPackId,
} from "../src/core/media/pack-selection";

const session = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    accessToken: "token-a",
    user: { id: "vault-account-a" } as { id: string } | null,
  },
  request: vi.fn(),
}));

vi.mock("../src/core/auth/session", () => ({
  authState: session.state,
  authenticatedAccountRequest: session.request,
  AuthApiError: class AuthApiError extends Error {
    constructor(
      message: string,
      readonly code = "AUTH_ERROR",
    ) {
      super(message);
    }
  },
}));

import {
  deleteCloudPersona,
  resolvePrivateVaultConflict,
  saveCloudConnection,
  saveCloudPersona,
  saveCloudPersonaCover,
  saveCloudPersonaMediaLibrary,
  saveLocalPersonaMediaLibrary,
  saveLocalPersonaMediaPack,
  readLegacyPersonaMediaLibrary,
  saveCloudPersonaMcpSelection,
  synchronizePrivateVault,
} from "../src/core/account/private-vault";

interface VaultRecord {
  kind: "connection" | "persona";
  id: string;
  version: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  updatedAt: string;
}

const accounts = ["vault-account-a", "vault-account-b"];
const server = new Map<string, Map<string, VaultRecord>>();
const keyOf = (kind: string, id: string) => `${kind}:${id}`;

function accountRecords(accountId: string) {
  let records = server.get(accountId);
  if (!records) {
    records = new Map();
    server.set(accountId, records);
  }
  return records;
}

function response(record: VaultRecord) {
  return structuredClone(record);
}

function putRemote(
  accountId: string,
  kind: VaultRecord["kind"],
  id: string,
  data: Record<string, unknown> | null,
  deleted = false,
) {
  const records = accountRecords(accountId);
  const previous = records.get(keyOf(kind, id));
  const record: VaultRecord = {
    kind,
    id,
    version: (previous?.version ?? 0) + 1,
    deleted,
    data: data ? structuredClone(data) : null,
    updatedAt: new Date().toISOString(),
  };
  records.set(keyOf(kind, id), record);
  return record;
}

async function mockVaultRequest(path: string, options: RequestInit = {}) {
  const owner = session.state.user?.id;
  if (!owner) throw new Error("No authenticated account");
  const records = accountRecords(owner);
  if (path === "/me/vault" && options.method === "GET")
    return { data: [...records.values()].map(response) };

  const url = new URL(path, "https://api.test");
  const match = /^\/me\/vault\/(connection|persona)\/([^/]+)$/u.exec(
    url.pathname,
  );
  if (!match) throw new Error(`Unexpected vault path: ${path}`);
  const kind = match[1] as VaultRecord["kind"];
  const id = decodeURIComponent(match[2]!);
  const key = keyOf(kind, id);
  const previous = records.get(key);
  if (options.method === "PUT") {
    const body = JSON.parse(String(options.body)) as {
      version: number;
      data: Record<string, unknown>;
    };
    if ((previous?.version ?? 0) !== body.version)
      throw new Error("Mock optimistic version conflict");
    return {
      data: response(putRemote(owner, kind, id, body.data)),
    };
  }
  if (options.method === "DELETE") {
    const version = Number(url.searchParams.get("version"));
    if ((previous?.version ?? 0) !== version)
      throw new Error("Mock optimistic version conflict");
    return {
      data: response(putRemote(owner, kind, id, null, true)),
    };
  }
  throw new Error(`Unexpected vault method: ${options.method}`);
}

function persona(overrides: Partial<Persona> = {}): Persona {
  return {
    id: "companion-1",
    name: "小星",
    avatar: "🌟",
    description: "温柔的伙伴",
    systemPrompt: "始终用自然的中文交流。",
    memory: "喜欢天文；上次聊了木星的卫星。",
    connectionId: "",
    model: "",
    temperature: 0.7,
    maxOutputTokens: 2048,
    memoryEnabled: true,
    createdAt: 10,
    updatedAt: 20,
    ...overrides,
  };
}

function connection(overrides: Partial<AiConnection> = {}): AiConnection {
  return {
    id: "connection-1",
    providerType: "openai",
    displayName: "Work API",
    baseUrl: "https://api.example.test/v1",
    apiKeyRef: "local-key-ref",
    defaultModel: "chat-model",
    enabled: true,
    requestTimeoutMs: 30_000,
    maxRetries: 1,
    createdAt: 10,
    updatedAt: 20,
    ...overrides,
  };
}

async function clearAccountDatabase(accountId: string) {
  await new StellaDatabase(
    `stellatalk-account-${encodeURIComponent(accountId)}`,
  )
    .delete()
    .catch(() => undefined);
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  session.state.status = "authenticated";
  session.state.accessToken = "token-a";
  session.state.user = { id: accounts[0]! };
  session.request.mockReset();
  session.request.mockImplementation(mockVaultRequest);
  server.clear();
  credentials.lock();
  deactivateAccountDatabase();
  await db.delete();
  await db.open();
  for (const accountId of accounts) await clearAccountDatabase(accountId);
  await activateAccountDatabase(accounts[0]);
  await credentials.clear();
});

afterEach(async () => {
  credentials.lock();
  deactivateAccountDatabase();
  vi.unstubAllGlobals();
});

describe("account private vault", () => {
  const cover = "data:image/png;base64,iVBORw0KGgo=";

  it.each([undefined, 0, 204800])(
    "saves partners with retired output setting %s through older vault APIs",
    async (maxOutputTokens) => {
      const companion = persona({ maxOutputTokens });
      await saveCloudPersona(companion);
      const remote = accountRecords(accounts[0]!).get(
        keyOf("persona", companion.id),
      );
      expect(remote?.data?.maxOutputTokens).toBe(2048);
      const saved = await db.personas.get(companion.id);
      expect(saved?.name).toBe(companion.name);
      if (maxOutputTokens === undefined || maxOutputTokens === 0)
        expect(saved).not.toHaveProperty("maxOutputTokens");
    },
  );

  it("图片与表情各200项仅保存至本机，第201项拒绝且不上传素材", async () => {
    const companion = persona();
    const image = (index: number) => ({
      id: `photo-${index}`,
      kind: "image" as const,
      name: `图片${index}`,
      url: cover,
      createdAt: 1,
    });
    const stickers = Array.from({ length: 200 }, (_, index) => ({
      ...image(index),
      id: `sticker-${index}`,
      kind: "sticker" as const,
    }));
    await saveCloudPersona(companion);
    session.request.mockClear();
    await saveLocalPersonaMediaLibrary(
      companion.id,
      "image",
      Array.from({ length: 200 }, (_, index) => image(index)),
    );
    await saveCloudPersonaMediaLibrary(companion.id, "sticker", stickers);
    await saveLocalPersonaMediaPack(companion.id, "character-neon-chime");
    const saved = (await db.personas.get(companion.id))!.mediaLibrary;
    expect(saved).toHaveLength(400);
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: "character-neon-chime",
      sticker: "character-neon-chime",
    });
    await expect(
      saveLocalPersonaMediaLibrary(
        companion.id,
        "image",
        Array.from({ length: 201 }, (_, index) => image(index)),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(session.request).not.toHaveBeenCalled();
    expect((await db.personas.get(companion.id))!.mediaLibrary).toEqual(saved);
    await synchronizePrivateVault();
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))!.data,
    ).not.toHaveProperty("mediaLibrary");
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))!.data,
    ).not.toHaveProperty("mediaPackId");
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))!.data,
    ).not.toHaveProperty("mediaPackIds");
  });

  it("云端旧200项先完整保存本机，再清理服务器副本并允许本机编辑", async () => {
    const mediaLibrary = Array.from({ length: 200 }, (_, index) => ({
      id: `legacy-${index}`,
      kind: index < 120 ? ("image" as const) : ("sticker" as const),
      name: `旧素材${index}`,
      url: cover,
      createdAt: 1,
    }));
    const companion = persona({ mediaLibrary });
    putRemote(
      accounts[0]!,
      "persona",
      companion.id,
      companion as unknown as Record<string, unknown>,
    );
    await synchronizePrivateVault();
    expect((await db.personas.get(companion.id))!.mediaLibrary).toEqual(
      mediaLibrary,
    );
    expect(await readLegacyPersonaMediaLibrary(companion.id)).toEqual(
      mediaLibrary,
    );
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))!.data,
    ).not.toHaveProperty("mediaLibrary");
    session.request.mockClear();
    await saveCloudPersonaMediaLibrary(
      companion.id,
      "image",
      mediaLibrary.slice(0, 20),
    );
    expect(session.request).not.toHaveBeenCalled();
    expect((await db.personas.get(companion.id))!.mediaLibrary).toEqual([
      ...mediaLibrary.slice(120),
      ...mediaLibrary.slice(0, 20),
    ]);
  });

  it.each([undefined, false, true])(
    "云端资料更新保留本机素材及角色绑定，发图选择 %j 保留",
    async (mediaExplicitlyDisabled) => {
      const companion = persona({
        agent: {
          enabled: true,
          tools: ["read_memory"],
          maxToolCalls: 4,
          ...(mediaExplicitlyDisabled !== undefined
            ? { mediaExplicitlyDisabled }
            : {}),
        },
      });
      const photo = {
        id: "photo",
        kind: "image" as const,
        name: "海边落日",
        url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        createdAt: 1,
      };
      await saveCloudPersona(companion);
      await saveCloudPersonaMediaLibrary(companion.id, "image", [photo]);
      await saveLocalPersonaMediaPack(companion.id, "character-neon-chime");
      await synchronizePrivateVault();
      const cloud = accountRecords(accounts[0]!).get(
        keyOf("persona", companion.id),
      )!;
      putRemote(accounts[0]!, "persona", companion.id, {
        ...cloud.data!,
        name: "云端新名字",
      });
      await synchronizePrivateVault();
      const restored = (await db.personas.get(companion.id))!;
      expect(restored.name).toBe("云端新名字");
      expect(restored.mediaLibrary).toEqual([photo]);
      expect(restored.mediaPackIds).toEqual({
        image: "character-neon-chime",
        sticker: "character-neon-chime",
      });
      expect(restored.agent?.mediaExplicitlyDisabled).toBe(
        mediaExplicitlyDisabled,
      );
      expect(
        resolveAgentConfiguration(restored.agent).tools.includes("send_media"),
      ).toBe(mediaExplicitlyDisabled !== true);
      expect(restored.agent?.tools).toContain("read_memory");
      expect(restored.agent?.maxToolCalls).toBe(4);
    },
  );

  it("旧云端迁移不会覆盖本机主动清空的库，角色素材包可解除", async () => {
    const companion = persona({ mediaLibrary: [] });
    await saveCloudPersona(companion);
    await saveLocalPersonaMediaPack(companion.id, "character-neon-chime");
    await saveLocalPersonaMediaPack(companion.id, undefined);
    const legacy = [
      {
        id: "old",
        kind: "image" as const,
        name: "旧图片",
        url: cover,
        createdAt: 1,
      },
    ];
    putRemote(accounts[0]!, "persona", companion.id, {
      ...companion,
      name: "新云端资料",
      mediaLibrary: legacy,
    });
    await synchronizePrivateVault();
    expect((await db.personas.get(companion.id))?.mediaLibrary).toEqual([]);
    expect((await db.personas.get(companion.id))?.mediaPackId).toBeUndefined();
    expect(await readLegacyPersonaMediaLibrary(companion.id)).toEqual(legacy);
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))?.data,
    ).not.toHaveProperty("mediaLibrary");
  });

  it("素材保存拒绝失效页面与已删除伙伴，错误不发网络请求", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    session.request.mockClear();
    await expect(
      saveLocalPersonaMediaLibrary(companion.id, "image", [], () => false),
    ).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    await expect(
      saveLocalPersonaMediaPack(companion.id, "fat-cat"),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await db.personas.delete(companion.id);
    await expect(
      saveLocalPersonaMediaLibrary(companion.id, "image", []),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(session.request).not.toHaveBeenCalled();
  });

  it("图片和表情独立绑定，解除其中一个不会影响另一个", async () => {
    const companion = persona({ mediaPackId: "character-neon-chime" });
    await saveCloudPersona(companion);
    session.request.mockClear();
    await saveLocalPersonaMediaPack(
      companion.id,
      "character-snowbell",
      undefined,
      "sticker",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: "character-neon-chime",
      sticker: "character-snowbell",
    });
    await saveLocalPersonaMediaPack(
      companion.id,
      undefined,
      undefined,
      "image",
    );
    const saved = (await db.personas.get(companion.id))!;
    expect(saved.mediaPackId).toBeUndefined();
    expect(saved.mediaPackIds).toEqual({ sticker: "character-snowbell" });
    expect(saved.updatedAt).toBe(companion.updatedAt);
    expect(session.request).not.toHaveBeenCalled();
    await synchronizePrivateVault();
    expect(
      session.request.mock.calls.every(
        ([, options]) => options.method === "GET",
      ),
    ).toBe(true);
  });

  it("只修改图片包时将未触碰的自动表情选择持久化在本机", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    expect(
      personaMediaPackChoice((await db.personas.get(companion.id))!, "sticker"),
    ).toBe(CONVERSATION_PET_MEDIA_PACK_ID);
    session.request.mockClear();
    await saveLocalPersonaMediaPack(
      companion.id,
      "character-neon-chime",
      undefined,
      "image",
    );
    const saved = (await db.personas.get(companion.id))!;
    expect(saved.mediaPackId).toBeUndefined();
    expect(saved.mediaPackIds).toEqual({
      image: "character-neon-chime",
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    expect(saved.updatedAt).toBe(companion.updatedAt);
    expect(
      personaMediaPackId(saved, "sticker", {
        kind: "private",
        personaId: companion.id,
        chatPetId: "character-snowbell",
      }),
    ).toBe("character-snowbell");
    expect(session.request).not.toHaveBeenCalled();
    await synchronizePrivateVault();
    expect(
      session.request.mock.calls.every(
        ([, options]) => options.method === "GET",
      ),
    ).toBe(true);
    const remote = accountRecords(accounts[0]!).get(
      keyOf("persona", companion.id),
    )!.data;
    expect(remote).not.toHaveProperty("mediaPackId");
    expect(remote).not.toHaveProperty("mediaPackIds");
  });

  it("明确关闭表情包保持关闭，重新选择自动跟随后恢复且不改变图片包", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    session.request.mockClear();
    await saveLocalPersonaMediaPack(
      companion.id,
      undefined,
      undefined,
      "sticker",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    expect(
      personaMediaPackChoice((await db.personas.get(companion.id))!, "sticker"),
    ).toBeUndefined();
    await saveLocalPersonaMediaPack(
      companion.id,
      "character-neon-chime",
      undefined,
      "image",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: "character-neon-chime",
    });
    await saveLocalPersonaMediaPack(
      companion.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      undefined,
      "sticker",
    );
    const restored = (await db.personas.get(companion.id))!;
    expect(restored.mediaPackIds).toEqual({
      image: "character-neon-chime",
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    expect(personaMediaPackChoice(restored, "sticker")).toBe(
      CONVERSATION_PET_MEDIA_PACK_ID,
    );
    expect(personaMediaPackId(restored, "image")).toBe("character-neon-chime");
    expect(restored.updatedAt).toBe(companion.updatedAt);
    expect(session.request).not.toHaveBeenCalled();
  });

  it("只修改表情时保留未触碰图片的自动跟随，也允许单独关闭并恢复图片", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    session.request.mockClear();
    await saveLocalPersonaMediaPack(
      companion.id,
      "character-snowbell",
      undefined,
      "sticker",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: "character-snowbell",
    });
    await saveLocalPersonaMediaPack(
      companion.id,
      undefined,
      undefined,
      "image",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      sticker: "character-snowbell",
    });
    await saveLocalPersonaMediaPack(
      companion.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      undefined,
      "image",
    );
    const restored = (await db.personas.get(companion.id))!;
    expect(restored.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: "character-snowbell",
    });
    expect(
      personaMediaPackId(restored, "image", {
        kind: "private",
        personaId: companion.id,
        chatPetId: "character-neon-chime",
      }),
    ).toBe("character-neon-chime");
    expect(restored.updatedAt).toBe(companion.updatedAt);
    expect(session.request).not.toHaveBeenCalled();
  });

  it("两类自动跟随标记都能保存，失效页面不能改写已有本机选择", async () => {
    const companion = persona({
      mediaPackIds: { image: "character-neon-chime" },
    });
    await saveCloudPersona(companion);
    session.request.mockClear();
    await expect(
      saveLocalPersonaMediaPack(
        companion.id,
        CONVERSATION_PET_MEDIA_PACK_ID,
        () => false,
        "image",
      ),
    ).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    await expect(
      saveLocalPersonaMediaPack(
        companion.id,
        CONVERSATION_PET_MEDIA_PACK_ID,
        () => false,
        "sticker",
      ),
    ).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual(
      companion.mediaPackIds,
    );
    expect(session.request).not.toHaveBeenCalled();
  });

  it.each<Partial<Record<"image" | "sticker", string>>>([
    {},
    { image: "custom:绯英", sticker: "custom:小白" },
    { sticker: CONVERSATION_PET_MEDIA_PACK_ID },
    { image: CONVERSATION_PET_MEDIA_PACK_ID },
    {
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    },
  ])(
    "云端资料编辑及同步保留本机图片与表情选择 %j，选择不进入云保险箱",
    async (mediaPackIds) => {
      const companion = persona({ mediaPackIds: {} });
      await saveCloudPersona(companion);
      await saveLocalPersonaMediaPack(
        companion.id,
        mediaPackIds.image,
        undefined,
        "image",
      );
      await saveLocalPersonaMediaPack(
        companion.id,
        mediaPackIds.sticker,
        undefined,
        "sticker",
      );
      const local = (await db.personas.get(companion.id))!;
      await saveCloudPersona({
        ...local,
        name: "本机修改的名称",
        updatedAt: local.updatedAt + 1,
      });
      const remote = accountRecords(accounts[0]!).get(
        keyOf("persona", companion.id),
      )!;
      expect(remote.data).not.toHaveProperty("mediaPackId");
      expect(remote.data).not.toHaveProperty("mediaPackIds");
      putRemote(accounts[0]!, "persona", companion.id, {
        ...remote.data!,
        name: "云端修改的名称",
      });
      await synchronizePrivateVault();
      const synchronized = (await db.personas.get(companion.id))!;
      expect(synchronized.name).toBe("云端修改的名称");
      expect(synchronized.mediaPackIds).toEqual(mediaPackIds);
      expect(personaMediaPackChoice(synchronized, "image")).toBe(
        mediaPackIds.image,
      );
      expect(personaMediaPackChoice(synchronized, "sticker")).toBe(
        mediaPackIds.sticker,
      );
    },
  );

  it("自动图片与表情选择按账号隔离，新设备恢复云资料时使用未触碰的本机默认", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    await saveLocalPersonaMediaPack(
      companion.id,
      undefined,
      undefined,
      "sticker",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    session.state.user = { id: accounts[1]! };
    await activateAccountDatabase(accounts[1]);
    await saveCloudPersona(companion);
    await saveLocalPersonaMediaPack(
      companion.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      undefined,
      "sticker",
    );
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    session.state.user = { id: accounts[0]! };
    await activateAccountDatabase(accounts[0]);
    expect((await db.personas.get(companion.id))?.mediaPackIds).toEqual({
      image: CONVERSATION_PET_MEDIA_PACK_ID,
    });
    await db.personas.clear();
    await synchronizePrivateVault();
    const fresh = (await db.personas.get(companion.id))!;
    expect(fresh.mediaPackId).toBeUndefined();
    expect(fresh.mediaPackIds).toBeUndefined();
    expect(personaMediaPackChoice(fresh, "image")).toBe(
      CONVERSATION_PET_MEDIA_PACK_ID,
    );
    expect(personaMediaPackChoice(fresh, "sticker")).toBe(
      CONVERSATION_PET_MEDIA_PACK_ID,
    );
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))!.data,
    ).not.toHaveProperty("mediaPackIds");
  });

  it("keeps partner covers independent through a fresh cloud restore and explicit default reset", async () => {
    const first = persona();
    const second = persona({ id: "companion-2", name: "第二位伙伴" });
    await saveCloudPersona(first);
    await saveCloudPersona(second);
    await saveCloudPersonaCover(first.id, cover);
    expect((await db.personas.get(second.id))?.cover).toBeUndefined();
    await db.personas.clear();
    await db.settings.where("key").startsWith("cloud:vault:v1:").delete();
    await synchronizePrivateVault();
    expect((await db.personas.get(first.id))?.cover).toBe(cover);
    expect((await db.personas.get(second.id))?.cover).toBeUndefined();
    await saveCloudPersonaCover(first.id, "");
    await db.personas.clear();
    await db.settings.where("key").startsWith("cloud:vault:v1:").delete();
    await synchronizePrivateVault();
    expect((await db.personas.get(first.id))?.cover).toBe("");
  });

  it("reads the latest queued persona and merges concurrent local edits without saving a draft", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    const earlier = saveCloudPersona({
      ...companion,
      name: "已保存的新名字",
      memory: "已保存的新记忆",
    });
    const result = saveCloudPersonaCover(companion.id, cover);
    await earlier;
    await result;
    expect(await db.personas.get(companion.id)).toMatchObject({
      name: "已保存的新名字",
      memory: "已保存的新记忆",
      cover,
    });

    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    session.request.mockImplementationOnce(
      async (path: string, options?: RequestInit) => {
        const response = await mockVaultRequest(path, options);
        started();
        await gate;
        return response;
      },
    );
    const clearing = saveCloudPersonaCover(companion.id, "");
    await entered;
    await db.personas.update(companion.id, {
      memory: "请求期间的新记忆",
      description: "请求期间的新简介",
    });
    release();
    await clearing;
    expect(await db.personas.get(companion.id)).toMatchObject({
      memory: "请求期间的新记忆",
      description: "请求期间的新简介",
      cover: "",
    });
    await synchronizePrivateVault();
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))?.data,
    ).toMatchObject({ memory: "请求期间的新记忆", cover: "" });
  });

  it("failed cover persistence retains the previous cover and can retry", async () => {
    const companion = persona({ cover });
    await saveCloudPersona(companion);
    session.request.mockRejectedValueOnce(new Error("网络暂不可用"));
    await expect(saveCloudPersonaCover(companion.id, "")).rejects.toThrow(
      "网络暂不可用",
    );
    expect((await db.personas.get(companion.id))?.cover).toBe(cover);
    await saveCloudPersonaCover(companion.id, "");
    expect((await db.personas.get(companion.id))?.cover).toBe("");
  });

  it("rejects external paths, malformed images and oversized covers before network writes", async () => {
    await saveCloudPersona(persona());
    session.request.mockClear();
    for (const invalid of [
      "https://example.test/x.png",
      "C:\\cover.png",
      "file:///cover.png",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/png;base64,SGVsbG8=",
      "data:image/png;base64," + "A".repeat(512 * 1024),
    ])
      await expect(
        saveCloudPersonaCover("companion-1", invalid),
      ).rejects.toThrow("封面格式无效");
    expect(session.request).not.toHaveBeenCalled();
  });

  it("does not revive a removed partner or apply a queued edit after its page changed", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    session.request.mockClear();
    await expect(
      saveCloudPersonaCover(companion.id, cover, () => false),
    ).rejects.toThrow("主页已切换");
    await db.personas.delete(companion.id);
    await expect(saveCloudPersonaCover(companion.id, cover)).rejects.toThrow(
      "已被删除",
    );
    expect(await db.personas.get(companion.id)).toBeUndefined();
    expect(session.request).not.toHaveBeenCalled();
  });

  it("does not recreate a partner deleted while a cover request is pending", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    session.request.mockImplementationOnce(
      async (path: string, options?: RequestInit) => {
        const response = await mockVaultRequest(path, options);
        started();
        await gate;
        return response;
      },
    );
    const operation = saveCloudPersonaCover(companion.id, cover);
    const checked = expect(operation).rejects.toThrow("已被删除或替换");
    await entered;
    await db.personas.delete(companion.id);
    release();
    await checked;
    expect(await db.personas.get(companion.id)).toBeUndefined();
  });

  it("keeps in-flight and queued cover saves out of a newly activated account", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    session.request.mockImplementationOnce(
      async (path: string, options?: RequestInit) => {
        const response = await mockVaultRequest(path, options);
        started();
        await gate;
        return response;
      },
    );
    const first = saveCloudPersonaCover(companion.id, cover);
    await entered;
    const second = saveCloudPersonaCover(companion.id, "");
    const results = Promise.allSettled([first, second]);
    session.state.user = { id: accounts[1]! };
    session.state.accessToken = "token-b";
    await activateAccountDatabase(accounts[1]);
    await db.personas.put(persona({ name: "另一个账号的同ID伙伴" }));
    release();
    expect(
      (await results).every((result) => result.status === "rejected"),
    ).toBe(true);
    expect(await db.personas.get(companion.id)).toMatchObject({
      name: "另一个账号的同ID伙伴",
    });
    expect((await db.personas.get(companion.id))?.cover).toBeUndefined();
    expect(accountRecords(accounts[1]!).size).toBe(0);
  });

  it("autosaves only MCP selection from the latest saved persona and enables selected services", async () => {
    const companion = persona({
      agent: {
        enabled: false,
        explicitlyDisabled: true,
        tools: ["read_memory"],
        maxToolCalls: 5,
      },
    });
    await saveCloudPersona(companion);
    await saveCloudPersonaMcpSelection(companion.id, ["mcp:exa"]);
    expect(await db.personas.get(companion.id)).toMatchObject({
      name: companion.name,
      memory: companion.memory,
      agent: {
        enabled: true,
        explicitlyDisabled: false,
        tools: ["read_memory", "mcp:exa"],
        maxToolCalls: 5,
      },
    });
    await db.personas.update(companion.id, { memory: "较新的已保存记忆" });
    await saveCloudPersonaMcpSelection(companion.id, []);
    expect(await db.personas.get(companion.id)).toMatchObject({
      name: companion.name,
      memory: "较新的已保存记忆",
      agent: { tools: ["read_memory", "send_media"], maxToolCalls: 5 },
    });
  });

  it("serializes rapid MCP changes and reads latest data after earlier cloud saves", async () => {
    const companion = persona({
      agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 4 },
    });
    await saveCloudPersona(companion);
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    session.request.mockImplementationOnce(
      async (path: string, options?: RequestInit) => {
        started();
        await gate;
        return mockVaultRequest(path, options);
      },
    );
    const earlier = saveCloudPersona({
      ...companion,
      memory: "云端队列中的新记忆",
      updatedAt: 21,
    });
    await entered;
    const checked = saveCloudPersonaMcpSelection(companion.id, ["mcp:exa"]);
    const unchecked = saveCloudPersonaMcpSelection(companion.id, []);
    const latest = saveCloudPersonaMcpSelection(companion.id, ["mcp:other"]);
    release();
    await Promise.all([earlier, checked, unchecked, latest]);
    expect(await db.personas.get(companion.id)).toMatchObject({
      memory: "云端队列中的新记忆",
      agent: {
        tools: ["read_memory", "send_media", "mcp:other"],
        maxToolCalls: 4,
      },
    });
  });

  it("failed MCP persistence leaves saved selection intact and allows retry", async () => {
    const companion = persona({
      agent: { enabled: true, tools: ["read_memory"], maxToolCalls: 3 },
    });
    await saveCloudPersona(companion);
    session.request.mockRejectedValueOnce(new Error("网络暂时不可用"));
    await expect(
      saveCloudPersonaMcpSelection(companion.id, ["mcp:exa"]),
    ).rejects.toThrow("网络暂时不可用");
    expect((await db.personas.get(companion.id))?.agent).toEqual(
      companion.agent,
    );
    await saveCloudPersonaMcpSelection(companion.id, ["mcp:exa"]);
    expect((await db.personas.get(companion.id))?.agent?.tools).toEqual([
      "read_memory",
      "send_media",
      "mcp:exa",
    ]);
  });

  it("account switch cannot commit an in-flight or queued MCP selection to another account", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    session.request.mockImplementationOnce(
      async (path: string, options?: RequestInit) => {
        const result = await mockVaultRequest(path, options);
        started();
        await gate;
        return result;
      },
    );
    const first = saveCloudPersonaMcpSelection(companion.id, ["mcp:exa"]);
    await entered;
    const second = saveCloudPersonaMcpSelection(companion.id, []);
    const results = Promise.allSettled([first, second]);
    session.state.user = { id: accounts[1]! };
    session.state.accessToken = "token-b";
    await activateAccountDatabase(accounts[1]);
    release();
    expect(
      (await results).every((result) => result.status === "rejected"),
    ).toBe(true);
    expect(await db.personas.toArray()).toEqual([]);
    expect(accountRecords(accounts[1]!).size).toBe(0);
  });

  it("keeps saved MCP selection and removal when a fresh local copy restores from cloud", async () => {
    const companion = persona({
      agent: {
        enabled: true,
        explicitlyDisabled: false,
        tools: ["read_memory", "mcp:exa"],
        maxToolCalls: 3,
      },
    });
    await saveCloudPersona(companion);
    expect((await db.personas.get(companion.id))?.agent?.tools).toEqual([
      "read_memory",
      "mcp:exa",
    ]);
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))?.data,
    ).toMatchObject({ agent: companion.agent });

    // Remove local content and sync metadata as on a fresh device. The read
    // must hydrate from the cloud response rather than a form or store cache.
    await db.personas.clear();
    await db.settings.where("key").startsWith("cloud:vault:v1:").delete();
    await synchronizePrivateVault();
    const restored = (await db.personas.get(companion.id))!;
    expect(restored.agent).toEqual(companion.agent);

    await saveCloudPersona({
      ...restored,
      agent: { ...restored.agent!, tools: ["read_memory"] },
      updatedAt: restored.updatedAt + 1,
    });
    await db.personas.clear();
    await db.settings.where("key").startsWith("cloud:vault:v1:").delete();
    await synchronizePrivateVault();
    expect((await db.personas.get(companion.id))?.agent).toEqual({
      ...companion.agent,
      tools: ["read_memory"],
    });
  });

  it("uploads persona memory and avatar, while connection keys stay locally encrypted", async () => {
    const companion = persona();
    await saveCloudPersona(companion);
    const remotePersona = accountRecords(accounts[0]!).get(
      keyOf("persona", companion.id),
    );
    expect(remotePersona?.data).toMatchObject({
      id: companion.id,
      name: companion.name,
      avatar: companion.avatar,
      systemPrompt: companion.systemPrompt,
      memory: companion.memory,
    });

    const localConnection = connection();
    const key = "only-for-local-encrypted-storage";
    await credentials.set(localConnection.apiKeyRef, key);
    await saveCloudConnection(localConnection);

    const remoteConnection = accountRecords(accounts[0]!).get(
      keyOf("connection", localConnection.id),
    );
    expect(remoteConnection?.data).toMatchObject({
      id: localConnection.id,
      displayName: localConnection.displayName,
      defaultModel: localConnection.defaultModel,
      apiKey: key,
    });
    expect(remoteConnection?.data).not.toHaveProperty("apiKeyRef");

    const storedConnection = (await db.ai_connections.get(localConnection.id))!;
    const storedCredential = (await db.credentials.get(
      localConnection.apiKeyRef,
    ))!;
    expect(storedConnection).not.toHaveProperty("apiKey");
    expect(JSON.stringify(storedCredential)).not.toContain(key);
    expect(JSON.stringify(await db.settings.toArray())).not.toContain(key);
    expect(await credentials.isEncrypted(localConnection.apiKeyRef)).toBe(true);

    credentials.lock();
    await credentials.restore([localConnection.apiKeyRef]);
    expect(credentials.get(localConnection.apiKeyRef)).toBe(key);
  });

  it("uploads existing records and restores remote records on startup sync", async () => {
    const localCompanion = persona({
      id: "local-companion",
      memory: "本地记忆",
    });
    await db.personas.put(localCompanion);
    putRemote(accounts[0]!, "persona", "remote-companion", {
      ...persona({
        id: "remote-companion",
        name: "远端伙伴",
        memory: "云端记忆",
      }),
    });
    const { apiKeyRef, ...remoteConnection } = connection({
      id: "remote-connection",
    });
    expect(apiKeyRef).toBe("local-key-ref");
    putRemote(accounts[0]!, "connection", "remote-connection", {
      ...remoteConnection,
      apiKey: "remote-private-key",
    });

    await synchronizePrivateVault();

    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", localCompanion.id))
        ?.data,
    ).toMatchObject({ memory: "本地记忆" });
    expect(await db.personas.get("remote-companion")).toMatchObject({
      name: "远端伙伴",
      memory: "云端记忆",
    });
    const restored = (await db.ai_connections.get("remote-connection"))!;
    expect(restored.apiKeyRef).not.toBe("untrusted-cloud-ref");
    expect(restored).not.toHaveProperty("apiKey");
    expect(credentials.get(restored.apiKeyRef)).toBe("remote-private-key");
    expect(await credentials.isEncrypted(restored.apiKeyRef)).toBe(true);
  });

  it("keeps a cloud key when its encrypted local copy is temporarily missing", async () => {
    const localConnection = connection();
    await credentials.set(localConnection.apiKeyRef, "retain-this-key");
    await saveCloudConnection(localConnection);
    await credentials.remove(localConnection.apiKeyRef);

    await saveCloudConnection(localConnection);

    expect(
      accountRecords(accounts[0]!).get(keyOf("connection", localConnection.id))
        ?.data?.apiKey,
    ).toBe("retain-this-key");
    expect(credentials.get(localConnection.apiKeyRef)).toBe("retain-this-key");
    expect(await credentials.isEncrypted(localConnection.apiKeyRef)).toBe(true);
  });

  it("blocks a response after the user switches account while the request is in flight", async () => {
    putRemote(accounts[0]!, "persona", "account-a-companion", {
      ...persona({ id: "account-a-companion" }),
    });
    let requestStarted!: () => void;
    let finishRequest!: () => void;
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      finishRequest = resolve;
    });
    session.request.mockImplementation(async (path, options) => {
      const result = await mockVaultRequest(path, options);
      requestStarted();
      await released;
      return result;
    });

    const syncing = synchronizePrivateVault();
    await started;
    session.state.user = { id: accounts[1]! };
    session.state.accessToken = "token-b";
    await activateAccountDatabase(accounts[1]);
    finishRequest();

    await expect(syncing).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(await db.personas.get("account-a-companion")).toBeUndefined();
    expect(session.request).toHaveBeenCalledTimes(1);
  });

  it("preserves both versions when optimistic sync detects a remote edit", async () => {
    const original = persona({
      id: "conflicted-companion",
      memory: "原始记忆",
    });
    await saveCloudPersona(original);
    const localEdit = { ...original, memory: "本机新记忆", updatedAt: 30 };
    await db.personas.put(localEdit);
    putRemote(accounts[0]!, "persona", original.id, {
      ...original,
      memory: "另一台设备的新记忆",
    });

    await expect(synchronizePrivateVault()).rejects.toMatchObject({
      code: "VAULT_CONFLICT",
    });

    expect(await db.personas.get(original.id)).toMatchObject({
      memory: "本机新记忆",
    });
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", original.id))?.data,
    ).toMatchObject({ memory: "另一台设备的新记忆" });
  });

  it("allows an explicit local conflict choice to upload the local version", async () => {
    const original = persona({ id: "local-choice", memory: "初始" });
    await saveCloudPersona(original);
    await db.personas.put({ ...original, memory: "选择本机", updatedAt: 30 });
    putRemote(accounts[0]!, "persona", original.id, {
      ...original,
      memory: "选择云端前的远端编辑",
    });
    await expect(synchronizePrivateVault()).rejects.toMatchObject({
      code: "VAULT_CONFLICT",
    });

    await resolvePrivateVaultConflict("local");

    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", original.id))?.data,
    ).toMatchObject({ memory: "选择本机" });
    expect(await db.personas.get(original.id)).toMatchObject({
      memory: "选择本机",
    });
  });

  it("allows an explicit cloud conflict choice to replace the local version", async () => {
    const original = persona({ id: "cloud-choice", memory: "初始" });
    await saveCloudPersona(original);
    await db.personas.put({ ...original, memory: "本机编辑", updatedAt: 30 });
    putRemote(accounts[0]!, "persona", original.id, {
      ...original,
      memory: "选择云端",
    });
    await expect(synchronizePrivateVault()).rejects.toMatchObject({
      code: "VAULT_CONFLICT",
    });

    await resolvePrivateVaultConflict("cloud");

    expect(await db.personas.get(original.id)).toMatchObject({
      memory: "选择云端",
    });
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", original.id))?.data,
    ).toMatchObject({ memory: "选择云端" });
  });

  it("does not resurrect stale local data over a cloud deletion tombstone", async () => {
    const stale = persona({ id: "deleted-companion", memory: "旧记忆" });
    const tombstone = putRemote(accounts[0]!, "persona", stale.id, null, true);
    await db.settings.put({
      key: `cloud:vault:v1:persona:${stale.id}`,
      value: { version: tombstone.version, hash: null },
    });
    await db.personas.put(stale);

    await expect(synchronizePrivateVault()).rejects.toMatchObject({
      code: "VAULT_CONFLICT",
    });

    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", stale.id)),
    ).toMatchObject({
      deleted: true,
      data: null,
    });
    expect(await db.personas.get(stale.id)).toMatchObject({ memory: "旧记忆" });
  });

  it("syncs and deletes local data without making network requests while anonymous", async () => {
    session.state.status = "anonymous";
    session.state.user = null;
    deactivateAccountDatabase();

    await saveCloudPersona(persona({ id: "offline-companion" }));
    await synchronizePrivateVault();

    expect(await db.personas.get("offline-companion")).toBeDefined();
    expect(session.request).not.toHaveBeenCalled();
  });

  it("writes a deletion tombstone and does not restore the deleted companion", async () => {
    const companion = persona({ id: "explicitly-deleted" });
    await saveCloudPersona(companion);
    await deleteCloudPersona(companion.id);

    expect(await db.personas.get(companion.id)).toBeUndefined();
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id)),
    ).toMatchObject({
      deleted: true,
      data: null,
      version: 2,
    });
    await synchronizePrivateVault();
    expect(await db.personas.get(companion.id)).toBeUndefined();
    expect(
      accountRecords(accounts[0]!).get(keyOf("persona", companion.id))?.deleted,
    ).toBe(true);
  });
});
