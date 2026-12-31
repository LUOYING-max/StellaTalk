import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { validateRecord } from "../src/data/repositories/validation";
import { resolveAgentConfiguration } from "../src/core/agent/configuration";
import type { Persona } from "../src/data/models";

const persona: Persona = {
  id: "legacy-media",
  name: "旧伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
});
afterEach(async () => {
  await db.delete();
});

describe("发图默认兼容的持久化", () => {
  it("旧伙伴的50项工具补发图后仍可保存、恢复，且不丢失已有权限", async () => {
    const tools = Array.from(
      { length: 50 },
      (_, index) => `mcp:service-${index}`,
    );
    const agent = resolveAgentConfiguration({
      enabled: true,
      tools,
      maxToolCalls: 3,
    });
    expect(agent.tools).toEqual([...tools, "send_media"]);
    await repository.savePersona({ ...persona, agent });
    const backup = await repository.exportData();
    await repository.importData(backup);
    expect((await db.personas.get(persona.id))?.agent).toEqual(agent);
    for (const invalidTools of [
      [...tools, "mcp:extra"],
      [...tools, "mcp:extra", "send_media"],
      [...tools, "send_media", "send_media"],
    ]) {
      expect(() =>
        validateRecord("personas", {
          ...persona,
          agent: { ...agent, tools: invalidTools },
        }),
      ).toThrow("personas.agent");
    }
  });

  it.each([undefined, false, true])(
    "发图选择 %j 经保存、初始化、备份恢复后保持语义",
    async (mediaExplicitlyDisabled) => {
      const agent = {
        enabled: true,
        tools: ["read_memory"],
        maxToolCalls: 5,
        ...(mediaExplicitlyDisabled !== undefined
          ? { mediaExplicitlyDisabled }
          : {}),
      };
      await repository.savePersona({ ...persona, agent });
      await repository.initialize();
      const backup = await repository.exportData();
      await db.personas.delete(persona.id);
      await repository.importData(backup);
      db.close();
      await db.open();
      await repository.initialize();
      const restored = (await db.personas.get(persona.id))!;
      expect(restored.agent).toEqual(agent);
      const resolved = resolveAgentConfiguration(restored.agent);
      expect(resolved.tools.includes("send_media")).toBe(
        mediaExplicitlyDisabled !== true,
      );
      expect(resolved.tools).toContain("read_memory");
      expect(resolved.maxToolCalls).toBe(5);
    },
  );

  it("发图选择严格校验布尔值", () => {
    for (const mediaExplicitlyDisabled of [
      null,
      "true",
      "false",
      0,
      1,
      {},
      [],
    ]) {
      expect(() =>
        validateRecord("personas", {
          ...persona,
          agent: {
            enabled: true,
            tools: [],
            maxToolCalls: 3,
            mediaExplicitlyDisabled,
          },
        }),
      ).toThrow("personas.agent");
    }
  });
});
