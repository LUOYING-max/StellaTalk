import { db } from "../../src/data/db";
import type { Persona } from "../../src/data/models";

// 测试显式建立联系人，生产初始化不再创建示例好友。
export function seedTestPersonas() {
  const identities = [
    ["persona-stella", "Stella", "✦"],
    ["persona-researcher", "知更", "◈"],
    ["persona-creator", "灵感", "✳"],
  ];
  return db.personas.bulkPut(
    identities.map(
      ([id, name, avatar]) =>
        ({
          id: id!,
          name: name!,
          avatar: avatar!,
          description: "测试联系人",
          systemPrompt: `你是 ${name}，请用清晰友好的中文回应。`,
          memory: "",
          connectionId: "",
          model: "",
          temperature: 0.7,
          maxOutputTokens: 2048,
          memoryEnabled: true,
          createdAt: 1,
          updatedAt: 2,
        }) satisfies Persona,
    ),
  );
}
