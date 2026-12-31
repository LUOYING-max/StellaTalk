import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activateAccountDatabase,
  deactivateAccountDatabase,
  db,
  StellaDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import type { Conversation, Persona } from "../src/data/models";

const accounts = ["rename-account-a", "rename-account-b"];
const persona = (name = "原名"): Persona => ({
  id: "same-persona",
  name,
  avatar: "星",
  description: "",
  systemPrompt: "人格设定",
  memory: "",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 2048,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 2,
});
const chat = (
  id: string,
  title: string,
  personaId = "same-persona",
): Conversation => ({
  id,
  kind: "private",
  title,
  personaId,
  createdAt: 1,
  lastMessageAt: 1,
});
beforeEach(async () => {
  deactivateAccountDatabase();
  localStorage.clear();
  await db.delete();
  await db.open();
  for (const account of accounts)
    await new StellaDatabase(
      `stellatalk-account-${encodeURIComponent(account)}`,
    ).delete();
  await activateAccountDatabase(accounts[0]);
});
afterEach(async () => {
  for (const account of accounts) {
    await activateAccountDatabase(account);
    await db.delete();
  }
  deactivateAccountDatabase();
  await db.delete();
});
describe("伙伴改名", () => {
  it("原子同步该伙伴所有自动标题，保留自定义标题和其他伙伴", async () => {
    await repository.savePersona(persona());
    await db.conversations.bulkPut([
      chat("auto-a", "与原名的对话"),
      chat("auto-b", "与原名的对话"),
      chat("custom", "我的专属会话"),
      chat("other", "与原名的对话", "other-persona"),
    ]);
    await repository.savePersona(persona("新名"));
    expect((await db.personas.get("same-persona"))?.name).toBe("新名");
    expect(
      (
        await db.conversations.bulkGet(["auto-a", "auto-b", "custom", "other"])
      ).map((item) => item?.title),
    ).toEqual(["与新名的对话", "与新名的对话", "我的专属会话", "与原名的对话"]);
    await repository.savePersona(persona("再次改名"));
    expect((await db.conversations.get("auto-a"))?.title).toBe(
      "与再次改名的对话",
    );
  });
  it("同ID伙伴改名只作用于当前账号", async () => {
    await repository.savePersona(persona());
    await db.conversations.put(chat("shared-chat", "与原名的对话"));
    await activateAccountDatabase(accounts[1]);
    await repository.savePersona(persona("其他账号"));
    await db.conversations.put(chat("shared-chat", "与其他账号的对话"));
    await activateAccountDatabase(accounts[0]);
    await repository.savePersona(persona("新名"));
    await activateAccountDatabase(accounts[1]);
    expect((await db.personas.get("same-persona"))?.name).toBe("其他账号");
    expect((await db.conversations.get("shared-chat"))?.title).toBe(
      "与其他账号的对话",
    );
  });
});
