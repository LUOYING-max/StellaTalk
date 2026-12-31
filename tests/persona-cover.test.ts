import { afterEach, beforeEach, expect, it } from "vitest";
import { db } from "../src/data/db";
import type { Persona } from "../src/data/models";
import { repository } from "../src/data/repositories";
import { parseBackup } from "../src/data/repositories/validation";

const cover = "data:image/png;base64,iVBORw0KGgo=";
const persona: Persona = {
  id: "cover-persona",
  name: "伙伴",
  avatar: "星",
  description: "简介",
  systemPrompt: "人格",
  memory: "记忆",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 2000,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 2,
};
beforeEach(async () => {
  await db.delete();
  await db.open();
  await repository.initialize();
});
afterEach(async () => {
  await db.delete();
});

it("keeps each partner cover after database reopen and full backup restore", async () => {
  await repository.savePersona({ ...persona, cover });
  await repository.savePersona({ ...persona, id: "another", cover: "" });
  db.close();
  await db.open();
  expect((await db.personas.get(persona.id))?.cover).toBe(cover);
  expect((await db.personas.get("another"))?.cover).toBe("");
  const backup = await repository.exportData();
  await db.personas.clear();
  await repository.importData(backup);
  expect((await db.personas.get(persona.id))?.cover).toBe(cover);
  expect((await db.personas.get("another"))?.cover).toBe("");
  const legacy = JSON.parse(backup);
  delete legacy.data.personas[0].cover;
  expect(
    parseBackup(JSON.stringify(legacy)).personas[0]?.cover,
  ).toBeUndefined();
});

it("rejects unsafe cover fields on both local saves and backup import without losing data", async () => {
  await repository.savePersona({ ...persona, cover });
  for (const invalid of [
    "https://example.test/cover.png",
    "C:\\pics\\cover.png",
    "data:image/png;base64,SGVsbG8=",
    "x".repeat(512 * 1024 + 1),
  ]) {
    await expect(
      repository.savePersona({ ...persona, cover: invalid }),
    ).rejects.toThrow("personas.cover");
    const backup = JSON.parse(await repository.exportData());
    backup.data.personas[0].cover = invalid;
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "personas.cover",
    );
    expect((await db.personas.get(persona.id))?.cover).toBe(cover);
  }
});
