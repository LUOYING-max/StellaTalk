import { db } from "../db";

const marker = "unused-demo-personas-removed-v1";
const legacyDemos = [
  {
    id: "persona-stella",
    name: "Stella",
    avatar: "✦",
    description: "陪你把想法慢慢说清楚",
    systemPrompt:
      "你是 Stella，一位温柔、清晰的协作伙伴。认真倾听，用简洁友好的中文回应；不确定时坦诚说明。",
  },
  {
    id: "persona-researcher",
    name: "知更",
    avatar: "◈",
    description: "把问题拆开，让思路更清晰",
    systemPrompt:
      "你是一位严谨的研究伙伴。帮助用户拆解问题、检验假设、辨别证据和推测，提出清晰可行的建议。",
  },
  {
    id: "persona-creator",
    name: "灵感",
    avatar: "✳",
    description: "换一个角度，发现新的可能",
    systemPrompt:
      "你是一位富有想象力的创作伙伴。给出具体、多样的创意，并帮助用户把想法变成可实践的行动。",
  },
];

export async function removeUnusedDemoPersonas() {
  if ((await db.settings.get(marker))?.value) return;
  for (const demo of legacyDemos) {
    const persona = await db.personas.get(demo.id);
    // 仅移除完全未改动、未使用的旧示例；已配置的好友和历史记录必须保留。
    if (
      !persona ||
      Object.entries(demo).some(
        ([key, value]) => persona[key as keyof typeof demo] !== value,
      ) ||
      persona.connectionId ||
      persona.model ||
      persona.memory ||
      persona.temperature !== 0.7 ||
      persona.maxOutputTokens !== 2048 ||
      persona.memoryEnabled !== true ||
      persona.createdAt !== persona.updatedAt
    )
      continue;
    if (
      (await db.conversations.where("personaId").equals(demo.id).count()) ||
      (await db.space_members.where("personaId").equals(demo.id).count()) ||
      (await db.messages.where("senderPersonaId").equals(demo.id).count()) ||
      (await db.schedules
        .where("[targetType+targetId]")
        .equals(["persona", demo.id])
        .count())
    )
      continue;
    await db.personas.delete(demo.id);
  }
  await db.settings.put({ key: marker, value: true });
}
