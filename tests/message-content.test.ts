import { describe, expect, it } from "vitest";
import { assistantContent, readableMessage } from "../src/data/message-content";
import type { Message } from "../src/data/models";

const id = "1feab870-d46f-4aae-a40d-f5e8f0390d59";
const message = (content: string): Message => ({
  id: "reply",
  conversationId: "chat",
  senderType: "assistant",
  senderPersonaId: id,
  content,
  status: "sent",
  createdAt: 1,
});

describe("聊天正文中的内部身份标记", () => {
  it.each([`[角色：${id}]`, `【角色: ${id}】`, "[角色：local-persona]"])(
    "移除前置内部标记并保留回复正文：%s",
    (prefix) => {
      expect(
        assistantContent(`${prefix}\n（小声）\n你好。`, "local-persona"),
      ).toBe("（小声）\n你好。");
    },
  );

  it("移除旧对话反复叠加的前缀，保留 Markdown 缩进和正文中提到的标签", () => {
    expect(
      assistantContent(`\uFEFF[角色：${id}]\n【角色：${id}】\n    code`),
    ).toBe("    code");
    const prose = `示例：[角色：${id}]\n\n这是一段说明。`;
    expect(assistantContent(prose, id)).toBe(prose);
    expect(assistantContent("[角色：医生]\n角色设定说明", id)).toBe(
      "[角色：医生]\n角色设定说明",
    );
    expect(assistantContent("```text\n[角色：" + id + "]\n```", id)).toBe(
      "```text\n[角色：" + id + "]\n```",
    );
  });

  it("SSE 分片不闪出半个内部标签，普通链接与方括号正文正常显示", () => {
    const prefix = `[角色：${id}]\n`;
    for (let length = 1; length <= prefix.length; length++)
      expect(assistantContent(prefix.slice(0, length), id, true)).toBe("");
    expect(assistantContent(prefix + "你好", id, true)).toBe("你好");
    expect(assistantContent("[链接](https://example.com)", id, true)).toBe(
      "[链接](https://example.com)",
    );
    expect(assistantContent("[角色扮演]正文", id, true)).toBe("[角色扮演]正文");
    expect(assistantContent("[", id)).toBe("[");
    const unfinished = "[角色：" + "x".repeat(220);
    expect(assistantContent(unfinished, id, true)).toBe(unfinished);
  });

  it("只清理助理显示，保留用户原文、消息关联和原始记录", () => {
    const original = message(`[角色：${id}]\n你好`);
    original.promptMessageId = "question";
    const clean = readableMessage(original);
    expect(clean.content).toBe("你好");
    expect(clean.promptMessageId).toBe("question");
    expect(original.content).toContain("[角色：");
    expect(readableMessage({ ...original, senderType: "user" }).content).toBe(
      original.content,
    );
    expect(readableMessage({ ...original, senderType: "system" }).content).toBe(
      original.content,
    );
  });
});

describe("图片和表情的内部占位提示", () => {
  it("移除截图中的历史表情状态，但保留正常聊天文字和附件", () => {
    const original = {
      ...message(
        "喏，这张是笑的。\n两张都是你要我才拿出来的。\n[表情；未提供可供模型查看的表情内容]",
      ),
      attachments: [
        {
          id: "happy",
          kind: "sticker" as const,
          name: "开心",
          mimeType: "image/png",
          size: 1,
        },
      ],
    };
    const clean = readableMessage(original);
    expect(clean.content).toBe("喏，这张是笑的。\n两张都是你要我才拿出来的。");
    expect(clean.attachments).toBe(original.attachments);
    expect(original.content).toContain("未提供可供模型查看");
  });

  it.each([
    "[Image #1]",
    "[image #12]",
    "[Image#3]",
    "[图片]",
    "[表情]",
    "[图片；未提供可供模型查看的图片内容]",
    "[表情; 当前连接未启用图片理解，无法查看表情内容]",
    "[图片；引用摘要不含图片内容]",
  ])("不把内部标签作为独立气泡显示：%s", (placeholder) => {
    expect(assistantContent(`你好。\n${placeholder}\n继续聊天。`)).toBe(
      "你好。\n继续聊天。",
    );
    expect(assistantContent(placeholder)).toBe("");
    expect(
      readableMessage({ ...message(placeholder), senderType: "user" }).content,
    ).toBe(placeholder);
  });

  it.each(["[Image #1]", "[表情；未提供可供模型查看的表情内容]"])(
    "流式分片不闪出半个附件标签：%s",
    (placeholder) => {
      for (let length = 1; length <= placeholder.length; length++) {
        expect(
          assistantContent(placeholder.slice(0, length), undefined, true),
        ).toBe("");
        expect(
          assistantContent(
            "你好。\n" + placeholder.slice(0, length),
            undefined,
            true,
          ),
        ).toBe("你好。");
      }
      expect(assistantContent("[Image #", undefined, false)).toBe("[Image #");
    },
  );

  it("保留解释中的文字、Markdown链接、代码和引用，不全局删除方括号", () => {
    for (const content of [
      "为什么会出现 [Image #1] 这样的提示？",
      "这是一个[表情]示例。",
      "[Image #1](https://example.com/photo)",
      "`[Image #1]`",
      "> [Image #1]",
      "    [Image #1]",
      "```text\n[Image #1]\n[表情；未提供可供模型查看的表情内容]\n```",
      "~~~text\n[Image #1]\n~~~",
      "[图片生成失败，请稍后重试]",
    ])
      expect(assistantContent(content)).toBe(content);
  });

  it("清理标签不改变其它代码块内的空行", () => {
    const content = "[Image #1]\n```text\n第一行\n\n\n第二行\n```";
    expect(assistantContent(content)).toBe("```text\n第一行\n\n\n第二行\n```");
  });

  it("不展示被模型复述的内部附件发送记录", () => {
    expect(
      assistantContent(
        "你好。\n（附件记录：此条历史消息已发送1 张图片和1 张表情，不含画面识别结果。）",
      ),
    ).toBe("你好。");
  });

  it("去掉句尾连写的占位提示，流式标签不闪烁，引用中的标签保留", () => {
    const placeholder = "[Image #1]";
    expect(assistantContent("给你一个抱抱。" + placeholder)).toBe(
      "给你一个抱抱。",
    );
    for (let length = 1; length <= placeholder.length; length++)
      expect(
        assistantContent(
          "给你一个抱抱。" + placeholder.slice(0, length),
          undefined,
          true,
        ),
      ).toBe("给你一个抱抱。");
    expect(assistantContent("原文是“你好。[Image #1]”")).toBe(
      "原文是“你好。[Image #1]”",
    );
  });
});
