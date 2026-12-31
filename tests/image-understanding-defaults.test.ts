import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import type { AiConnection, ProviderType } from "../src/data/models";

const connection = (
  id = "images",
  providerType: ProviderType = "openai",
): AiConnection => ({
  id,
  providerType,
  displayName: "图片默认连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: `key-${id}`,
  defaultModel: "selected-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
});

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
});
afterEach(async () => {
  await db.delete();
});

describe("图片理解开关默认开启", () => {
  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s 新连接缺省开关在保存校验时写入 true",
    async (provider) => {
      const input = connection("new", provider);
      expect(
        validateRecord<AiConnection>("connections", input).supportsImages,
      ).toBe(true);
      await repository.saveConnection(input);
      expect((await db.ai_connections.get(input.id))?.supportsImages).toBe(
        true,
      );
    },
  );

  it("初始化只补齐旧连接缺字段，不覆盖明确关闭或改动其他配置", async () => {
    const missing = connection("missing");
    const disabled = { ...connection("disabled"), supportsImages: false };
    await db.ai_connections.bulkPut([missing, disabled]);
    await repository.initialize();
    expect(await db.ai_connections.get(missing.id)).toEqual({
      ...missing,
      supportsImages: true,
    });
    expect(await db.ai_connections.get(disabled.id)).toEqual(disabled);
    await repository.initialize();
    expect((await db.ai_connections.get(disabled.id))?.supportsImages).toBe(
      false,
    );
  });

  it.each([2, 3])(
    "v%s 导入缺字段默认开启，显式关闭往返保留",
    async (version) => {
      await repository.initialize();
      const backup = JSON.parse(await repository.exportData());
      backup.version = version;
      backup.data.connections = [
        connection("missing"),
        { ...connection("disabled"), supportsImages: false },
      ];
      const source = JSON.stringify(backup);
      expect(
        parseBackup(source).connections.map((item) => item.supportsImages),
      ).toEqual([true, false]);
      await repository.importData(source);
      await repository.initialize();
      expect((await db.ai_connections.get("missing"))?.supportsImages).toBe(
        true,
      );
      expect((await db.ai_connections.get("disabled"))?.supportsImages).toBe(
        false,
      );
      const exported = parseBackup(await repository.exportData());
      expect(
        exported.connections.find((item) => item.id === "disabled")
          ?.supportsImages,
      ).toBe(false);
    },
  );

  it("旧版 localStorage 迁移保持全部协议缺省开启及显式关闭", () => {
    const connections = ["openai", "anthropic", "gemini"].flatMap(
      (provider) => [
        {
          id: `${provider}-default`,
          provider,
          name: `${provider}默认`,
          endpoint: "https://example.test/v1",
          model: "selected-model",
        },
        {
          id: `${provider}-disabled`,
          provider,
          name: `${provider}关闭`,
          endpoint: "https://example.test/v1",
          model: "selected-model",
          supportsImages: false,
        },
      ],
    );
    const migrated = migrateLegacy(JSON.stringify({ connections }));
    expect(migrated.connections.map((item) => item.supportsImages)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });

  it("用户关闭后保存、再次初始化和备份恢复均保持关闭", async () => {
    const input = connection();
    await repository.saveConnection(input);
    await repository.saveConnection({ ...input, supportsImages: false });
    await repository.initialize();
    const backup = await repository.exportData();
    await repository.saveConnection({ ...input, supportsImages: true });
    await repository.importData(backup);
    expect((await db.ai_connections.get(input.id))?.supportsImages).toBe(false);
  });

  it("缺省不等于弱化校验，无效开关值仍被拒绝", () => {
    for (const supportsImages of [null, "true", "false", 0, 1, {}, []])
      expect(() =>
        validateRecord("connections", { ...connection(), supportsImages }),
      ).toThrow("connections.supportsImages");
  });
});
