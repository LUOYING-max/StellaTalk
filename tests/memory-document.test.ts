import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  appendMemoryText,
  exportPersonaDocument,
  MAX_MEMORY_FILE_BYTES,
  parseMemoryDocument,
  readMemoryDocument,
} from "../src/core/memory/document";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import { parseBackup } from "../src/data/repositories/validation";
import { seedTestPersonas } from "./fixtures/personas";

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
});
afterAll(async () => {
  await db.delete();
});

describe("本地性格与记忆文档", () => {
  it("支持 UTF-8 BOM、换行与 Markdown，不执行或改写文档内容", () => {
    expect(
      parseMemoryDocument("\uFEFF# 记忆\r\n喜欢樱花\r共同经历", "memory.MD"),
    ).toEqual({ kind: "text", text: "# 记忆\n喜欢樱花\n共同经历" });
    expect(
      parseMemoryDocument("<script>本地原文</script>", "memory.txt"),
    ).toEqual({ kind: "text", text: "<script>本地原文</script>" });
  });
  it("拒绝空文件、二进制、未知扩展名和超长内容", () => {
    for (const [content, name] of [
      [" ", "a.txt"],
      ["a\0b", "a.md"],
      ["memory", "a.pdf"],
      ["x".repeat(100001), "a.txt"],
      ["{}", "a.json"],
      ["{", "a.json"],
    ])
      expect(() => parseMemoryDocument(content!, name!)).toThrow();
  });
  it("读取前限制大小，严格拒绝非 UTF-8 编码", async () => {
    await expect(
      readMemoryDocument({ size: MAX_MEMORY_FILE_BYTES + 1 } as File),
    ).rejects.toThrow("1 MB");
    await expect(
      readMemoryDocument({
        size: 2,
        name: "bad.txt",
        arrayBuffer: async () => new Uint8Array([0xc3, 0x28]).buffer,
      } as File),
    ).rejects.toThrow("UTF-8");
    const bytes = new TextEncoder().encode("记住我的生日");
    await expect(
      readMemoryDocument({
        size: bytes.length,
        name: "memory.txt",
        arrayBuffer: async () => bytes.buffer,
      } as File),
    ).resolves.toEqual({ kind: "text", text: "记住我的生日" });
  });
  it.each(["pdf", "doc", "docx"])(
    "%s 损坏文件提示对应格式问题，不误报为 UTF-8 编码问题",
    async (extension) => {
      await expect(
        readMemoryDocument({
          size: 2,
          name: `角色.${extension}`,
          arrayBuffer: async () => new Uint8Array([0xc3, 0x28]).buffer,
        } as File),
      ).rejects.toThrow(extension === "pdf" ? "PDF 文件内容" : "Word 文档损坏");
    },
  );
  it("文本追加保留旧记忆，超出上限时不返回部分内容", () => {
    expect(appendMemoryText("旧记忆\n", "新记忆")).toBe("旧记忆\n\n新记忆");
    expect(appendMemoryText("", "第一条记忆")).toBe("第一条记忆");
    expect(() => appendMemoryText("a".repeat(100000), "新记忆")).toThrow();
  });
  it.each(["性格温柔", ""])(
    "角色文档性格%j可往返迁移，白名单排除密钥和模型连接",
    async (systemPrompt) => {
      await seedTestPersonas();
      const persona = (await db.personas.get("persona-stella"))!;
      const json = exportPersonaDocument({
        ...persona,
        systemPrompt,
        memory: "喜欢猫与樱花",
        connectionId: "private-connection",
      });
      expect(json).not.toContain("private-connection");
      const parsed = parseMemoryDocument(json, "角色.json");
      expect(parsed.kind).toBe("persona");
      if (parsed.kind === "persona")
        expect(parsed.document).toMatchObject({
          systemPrompt,
          memory: "喜欢猫与樱花",
        });
      expect(() =>
        parseMemoryDocument(
          JSON.stringify({ ...JSON.parse(json), apiKey: "secret" }),
          "bad.json",
        ),
      ).toThrow();
    },
  );
  it("昵称与长期记忆持久化、备份恢复，旧备份补默认字段", async () => {
    await repository.initialize();
    await seedTestPersonas();
    const persona = (await db.personas.get("persona-stella"))!;
    await repository.savePersona({ ...persona, memory: "我们曾一起看樱花" });
    await repository.setSettings({ userName: "小樱" });
    const backup = await repository.exportData();
    await repository.setSettings({ userName: "新昵称" });
    await repository.importData(backup);
    expect((await repository.getSettings()).userName).toBe("小樱");
    expect((await db.personas.get(persona.id))?.memory).toBe(
      "我们曾一起看樱花",
    );
    const old = JSON.parse(backup);
    delete old.data.settings.userName;
    delete old.data.personas[0].memory;
    expect(parseBackup(JSON.stringify(old)).settings.userName).toBe("我");
    expect(parseBackup(JSON.stringify(old)).personas[0]?.memory).toBe("");
    await expect(repository.setSettings({ userName: " " })).rejects.toThrow(
      "userName",
    );
    await expect(
      repository.setSettings({ userName: "x".repeat(41) }),
    ).rejects.toThrow("userName");
    expect((await repository.getSettings()).userName).toBe("小樱");
    expect(
      migrateLegacy(JSON.stringify({ settings: { userName: "旧昵称" } }))
        .settings.userName,
    ).toBe("旧昵称");
  });
});

const demo = () => ({
  id: "persona-stella",
  name: "Stella",
  avatar: "✦",
  description: "陪你把想法慢慢说清楚",
  systemPrompt:
    "你是 Stella，一位温柔、清晰的协作伙伴。认真倾听，用简洁友好的中文回应；不确定时坦诚说明。",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 2048,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
});
describe("删除未使用的示例好友", () => {
  it("仅删除原封未动且无引用的默认示例，刷新不会重新创建", async () => {
    await db.personas.put(demo());
    await repository.initialize();
    expect(await db.personas.count()).toBe(0);
    await repository.initialize();
    expect(await db.personas.count()).toBe(0);
  });
  it.each(["edited", "memory", "conversation", "message", "member", "task"])(
    "保留已有 %s 的示例角色",
    async (reason) => {
      const persona = demo();
      await db.personas.put(
        reason === "edited"
          ? { ...persona, updatedAt: 2 }
          : reason === "memory"
            ? { ...persona, memory: "用户的记忆" }
            : persona,
      );
      if (reason === "conversation")
        await db.conversations.put({
          id: "c",
          kind: "private",
          personaId: persona.id,
          title: "对话",
          createdAt: 1,
          lastMessageAt: 1,
        });
      if (reason === "message")
        await db.messages.put({
          id: "m",
          conversationId: "g",
          senderType: "assistant",
          senderPersonaId: persona.id,
          content: "历史",
          status: "sent",
          createdAt: 1,
        });
      if (reason === "member")
        await db.space_members.put({
          spaceId: "g",
          personaId: persona.id,
          sortOrder: 0,
          isModerator: false,
        });
      if (reason === "task")
        await db.schedules.put({
          id: "t",
          name: "任务",
          targetType: "persona",
          targetId: persona.id,
          enabled: false,
          scheduleType: "once",
          localTime: "08:00",
          weekdays: [],
          nextRunAt: 1,
          timezone: "Asia/Shanghai",
          prompt: "提醒",
          notificationEnabled: false,
          missedPolicy: "skip",
          createdAt: 1,
          updatedAt: 1,
        });
      await repository.initialize();
      expect(await db.personas.get(persona.id)).toBeDefined();
    },
  );
});
