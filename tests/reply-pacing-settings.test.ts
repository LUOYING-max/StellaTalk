import { afterEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import type { AppSettings } from "../src/data/models";
import {
  DEFAULT_SETTINGS,
  validateRecord,
} from "../src/data/repositories/validation";

afterEach(async () => {
  await db.delete();
});
describe("回复速度设置", () => {
  it("旧设置和旧备份缺省为自然速度，非法值不写入", () => {
    const old = { ...DEFAULT_SETTINGS };
    delete old.replySpeed;
    expect(validateRecord<AppSettings>("settings", old).replySpeed).toBe(
      "natural",
    );
    expect(() =>
      validateRecord("settings", { ...old, replySpeed: "instant" }),
    ).toThrow();
  });
  it("速度按本地账号偏好保存，读取和备份保留选择", async () => {
    await db.open();
    await repository.initialize();
    await repository.setSettings({ replySpeed: "slow" });
    expect((await repository.getSettings()).replySpeed).toBe("slow");
    expect(
      JSON.parse(await repository.exportData()).data.settings.replySpeed,
    ).toBe("slow");
    await expect(
      repository.setSettings({ replySpeed: "instant" as "slow" }),
    ).rejects.toThrow();
    expect((await repository.getSettings()).replySpeed).toBe("slow");
  });
});
