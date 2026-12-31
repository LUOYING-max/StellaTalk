import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import {
  blobDataUrl,
  prepareImageAttachment,
} from "../src/core/media/attachments";
import { getProvider } from "../src/data/providers";
import { buildMessageTimeContext } from "../src/core/network/time-context";
import {
  buildContext,
  estimateContentTokens,
  estimateTokens,
  IMAGE_TOKEN_ALLOWANCE,
  MEDIA_CONTEXT_GUIDANCE,
  MEDIA_REFERENCE_PREFIX,
} from "../src/core/network/context";
import {
  cancelAll,
  deleteMessage,
  getEphemeralMessages,
  retryMessage,
  sendMessage,
} from "../src/core/network/chat";
import type {
  AiConnection,
  ChatRequest,
  Conversation,
  Message,
  MessageAttachment,
  Persona,
  ProviderType,
} from "../src/data/models";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3WQAAAAASUVORK5CYII=";
const imageUrl = `data:image/png;base64,${png}`;
const gif = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const attachment = (id = "image"): MessageAttachment => ({
  id,
  kind: "image",
  name: "photo.png",
  mimeType: "image/png",
  size: 1,
});
const imageMessage = (id = "prompt"): Message => ({
  id,
  conversationId: "chat",
  senderType: "user",
  content: "",
  status: "sent",
  attachments: [attachment()],
  createdAt: 1,
});
const connection = (providerType: ProviderType = "openai"): AiConnection => ({
  id: "connection",
  providerType,
  displayName: "Vision",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "vision-key",
  defaultModel: "user-selected-model",
  enabled: true,
  supportsImages: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
});
const persona: Persona = {
  id: "persona",
  name: "Companion",
  avatar: "",
  description: "",
  systemPrompt: "Answer briefly",
  connectionId: "connection",
  model: "user-selected-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const chat: Conversation = {
  id: "chat",
  kind: "private",
  title: "Vision",
  personaId: "persona",
  createdAt: 1,
  lastMessageAt: 1,
};
const request: ChatRequest = {
  model: "user-selected-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  messages: [
    { role: "system", content: "System" },
    {
      role: "user",
      content: [
        { type: "text", text: "What is in this image?" },
        { type: "image_url", image_url: { url: imageUrl } },
      ],
    },
  ],
};
const response = (provider: ProviderType = "openai") =>
  new Response(
    JSON.stringify(
      provider === "anthropic"
        ? { content: [{ type: "text", text: "A picture" }] }
        : provider === "gemini"
          ? {
              candidates: [
                {
                  content: { parts: [{ text: "A picture" }] },
                  finishReason: "STOP",
                },
              ],
            }
          : {
              choices: [
                { message: { content: "A picture" }, finish_reason: "stop" },
              ],
            },
    ),
    { headers: { "content-type": "application/json" } },
  );
async function imageAttachment(marker?: number) {
  return repository.saveMedia(
    new Blob(
      [
        Uint8Array.from(atob(png), (char) => char.charCodeAt(0)),
        ...(marker === undefined ? [] : [Uint8Array.of(marker)]),
      ],
      { type: "image/png" },
    ),
    {
      kind: "image",
      name: "photo.png",
      width: 1,
      height: 1,
    },
  );
}
async function importedSticker(
  name: string,
  mimeType = "image/png",
  data = png,
) {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      onload?: () => void;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  return prepareImageAttachment(
    new File(
      [Uint8Array.from(atob(data), (char) => char.charCodeAt(0))],
      name,
      { type: mimeType },
    ),
    "sticker",
  );
}
async function seed(supportsImages = true) {
  await repository.saveConnection({ ...connection(), supportsImages });
  await repository.savePersona(persona);
  await repository.createConversation(chat);
}
beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
  await db.open();
  await credentials.set("vision-key", "private-test-key");
});
afterEach(async () => {
  cancelAll();
  credentials.lock();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await db.delete();
});

describe("multimodal context", () => {
  it("keeps the complete supplied context by default without a local token ceiling", () => {
    const system = "设".repeat(20000);
    const messages = [
      {
        ...imageMessage("old"),
        content: "旧".repeat(20000),
        attachments: undefined,
      },
      {
        ...imageMessage("latest"),
        content: "最新问题",
        attachments: undefined,
      },
    ];
    const result = buildContext(system, messages);
    expect(result).toHaveLength(3);
    expect(result[0]!.content === system).toBe(true);
    expect(result[1]!.content === messages[0]!.content).toBe(true);
  });

  it("keeps image text unchanged and counts original send times only in internal system context", () => {
    const original = {
      ...imageMessage(),
      content: "Which day was this picture taken?",
      createdAt: Date.parse("2026-10-28T16:05:06Z"),
    };
    const marker = buildMessageTimeContext(original.createdAt);
    const options = { supportsImages: true, includeMessageTimes: true };
    const context = buildContext("", [original], 5000, options);
    const content = context[1]!.content;
    expect(content).toEqual([
      { type: "text", text: `${original.content}\n[图片]` },
      {
        type: "image_url",
        image_url: { url: MEDIA_REFERENCE_PREFIX + "image" },
      },
    ]);
    expect(context[0]!.content).toContain(`1. user | ${marker}`);
    const cost =
      estimateContentTokens(content) +
      estimateContentTokens(context[0]!.content) +
      18;
    expect(buildContext("", [original], cost, options)[1]!.content).toEqual(
      content,
    );
    expect(() => buildContext("", [original], cost - 1, options)).toThrowError(
      expect.objectContaining({ code: "CONTEXT_LENGTH" }),
    );
    expect(original.content).toBe("Which day was this picture taken?");
  });

  it("indexes only retained messages after trimming and never turns an assistant timestamp into a reply example", () => {
    const options = { includeMessageTimes: true };
    const messages: Message[] = [
      {
        ...imageMessage("discarded"),
        attachments: undefined,
        content: "旧".repeat(2000),
        createdAt: Date.parse("2026-10-25T23:10:00Z"),
      },
      {
        ...imageMessage("question"),
        attachments: undefined,
        content: "明天继续吗？",
        createdAt: Date.parse("2026-10-28T23:10:00Z"),
      },
      {
        ...imageMessage("answer"),
        senderType: "assistant",
        attachments: undefined,
        content: "好，我们继续。",
        createdAt: Date.parse("2026-10-28T23:11:00Z"),
      },
      {
        ...imageMessage("latest"),
        attachments: undefined,
        content: "昨天说到哪里了？",
        createdAt: Date.parse("2026-10-29T23:10:00Z"),
      },
    ];
    const retained = buildContext("Rules", messages.slice(1), 5000, options);
    const exactBudget = retained.reduce(
      (sum, item) =>
        sum +
        estimateContentTokens(item.content) +
        (item.role === "system" ? 12 : 6),
      0,
    );
    const trimmed = buildContext("Rules", messages, exactBudget, options);
    expect(trimmed).toEqual(retained);
    expect(trimmed[0]!.content).not.toContain(
      buildMessageTimeContext(messages[0]!.createdAt),
    );
    expect(trimmed[0]!.content).toContain(
      `1. user | ${buildMessageTimeContext(messages[1]!.createdAt)}`,
    );
    expect(trimmed[0]!.content).toContain(
      `2. assistant | ${buildMessageTimeContext(messages[2]!.createdAt)}`,
    );
    expect(trimmed[0]!.content).toContain(
      `3. user | ${buildMessageTimeContext(messages[3]!.createdAt)}`,
    );
    expect(trimmed.slice(1).map((item) => item.content)).toEqual([
      "明天继续吗？",
      "好，我们继续。",
      "昨天说到哪里了？",
    ]);
    const tighter = buildContext("Rules", messages, exactBudget - 1, options);
    expect(tighter[0]!.content).toContain(
      `1. assistant | ${buildMessageTimeContext(messages[2]!.createdAt)}`,
    );
    expect(tighter[0]!.content).toContain(
      `2. user | ${buildMessageTimeContext(messages[3]!.createdAt)}`,
    );
    expect(tighter[0]!.content).not.toContain(
      buildMessageTimeContext(messages[1]!.createdAt),
    );
    expect(
      tighter.reduce(
        (sum, item) =>
          sum +
          estimateTokens(typeof item.content === "string" ? item.content : "") +
          (item.role === "system" ? 12 : 6),
        0,
      ),
    ).toBeLessThanOrEqual(exactBudget - 1);
  });

  it("keeps image-only prompts and accounts for image cost without counting base64 as text", () => {
    const context = buildContext("", [imageMessage()], 5000, {
      supportsImages: true,
    });
    expect(context).toHaveLength(2);
    expect(context.find((item) => item.role === "system")?.content).toContain(
      MEDIA_CONTEXT_GUIDANCE,
    );
    expect(
      context.find((item) => item.role === "user")!.content,
    ).toContainEqual({
      type: "image_url",
      image_url: { url: MEDIA_REFERENCE_PREFIX + "image" },
    });
    expect(
      estimateContentTokens([
        { type: "image_url", image_url: { url: imageUrl } },
      ]),
    ).toBe(IMAGE_TOKEN_ALLOWANCE);
    expect(() =>
      buildContext("", [imageMessage()], 1000, { supportsImages: true }),
    ).toThrowError(expect.objectContaining({ code: "CONTEXT_LENGTH" }));
  });
  it("trims complete old image messages before resolving local blobs", () => {
    const latest = {
      ...imageMessage("latest"),
      content: "Latest question",
      attachments: undefined,
      createdAt: 2,
    };
    const context = buildContext("", [imageMessage("old"), latest], 100, {
      supportsImages: true,
    });
    expect(context).toEqual([{ role: "user", content: "Latest question" }]);
  });
  it("uses honest historical image/sticker placeholders without treating filenames as descriptions", () => {
    const image = imageMessage();
    const sticker = {
      ...imageMessage("sticker"),
      attachments: [
        {
          ...attachment(),
          kind: "sticker" as const,
          name: "1699325162358.png",
        },
      ],
    };
    const context = buildContext("", [image, sticker]);
    const inputs = context.filter((item) => item.role === "user");
    expect(inputs[0]!.content).toContain("无法查看图片内容");
    expect(inputs[1]!.content).toBe(
      "[表情；当前连接未启用图片理解，无法查看表情内容]",
    );
    expect(JSON.stringify(context)).not.toContain("1699325162358");
  });
  it("records sent assistant attachments as events without teaching the model an unavailable-image reply", () => {
    const context = buildContext(
      "",
      [{ ...imageMessage(), senderType: "assistant" }],
      5000,
      { supportsImages: true },
    );
    expect(context.find((item) => item.role === "assistant")?.content).toBe(
      "（附件记录：此条历史消息已发送1 张图片，不含画面识别结果。）",
    );
    expect(context.find((item) => item.role === "system")?.content).toContain(
      "不要在回复中复述",
    );
    expect(JSON.stringify(context)).not.toContain("未提供可供模型查看");
    expect(JSON.stringify(context)).not.toContain("photo.png");
  });

  it("keeps assistant prose and records multiple real attachment kinds without inventing visual details", () => {
    const original: Message = {
      ...imageMessage(),
      senderType: "assistant",
      content: "给你一个开心表情，还有一张图片。",
      attachments: [
        attachment(),
        { ...attachment("happy"), kind: "sticker", name: "1699325162358.png" },
      ],
    };
    const context = buildContext("", [original], 5000, {
      supportsImages: true,
    });
    const content = context.find((item) => item.role === "assistant")!.content;
    expect(content).toBe(
      original.content +
        "\n（附件记录：此条历史消息已发送1 张图片和1 张表情，不含画面识别结果。）",
    );
    expect(JSON.stringify(context)).not.toContain("1699325162358");
    expect(JSON.stringify(context)).not.toContain(MEDIA_REFERENCE_PREFIX);
    expect(original.content).toBe("给你一个开心表情，还有一张图片。");
  });
  it("leaves plain text request structure unchanged", () => {
    expect(
      buildContext("System", [
        { ...imageMessage(), content: "Hello", attachments: undefined },
      ]),
    ).toEqual([
      { role: "system", content: "System" },
      { role: "user", content: "Hello" },
    ]);
  });
});

describe("provider image formats", () => {
  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s defaults a missing image switch to enabled while preserving image bytes",
    async (provider) => {
      const legacy = connection(provider);
      delete legacy.supportsImages;
      const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
        init.method === "GET"
          ? new Response(JSON.stringify({ max_output_tokens: 131072 }), {
              headers: { "Content-Type": "application/json" },
            })
          : response(provider),
      );
      vi.stubGlobal("fetch", fetcher);
      for await (const chunk of getProvider(provider).streamChat(
        legacy,
        request,
        new AbortController().signal,
      ))
        void chunk;
      expect(fetcher).toHaveBeenCalledOnce();
      const init = (
        fetcher.mock.calls as unknown as [string, RequestInit][]
      )[0]![1];
      expect(String(init.body)).toContain(png);
    },
  );

  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s sends real image bytes in its native format",
    async (provider) => {
      const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
        init.method === "GET"
          ? new Response(JSON.stringify({ max_output_tokens: 131072 }), {
              headers: { "Content-Type": "application/json" },
            })
          : response(provider),
      );
      vi.stubGlobal("fetch", fetcher);
      for await (const chunk of getProvider(provider).streamChat(
        connection(provider),
        request,
        new AbortController().signal,
      ))
        void chunk;
      const init = (
        fetcher.mock.calls as unknown as [string, RequestInit][]
      )[0]![1];
      const body = JSON.parse(String(init.body));
      if (provider === "openai")
        expect(body.messages).toEqual(request.messages);
      else if (provider === "anthropic") {
        expect(body.system).toBe("System");
        expect(body.messages[0].content).toEqual([
          { type: "text", text: "What is in this image?" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: png },
          },
        ]);
      } else {
        expect(body.systemInstruction).toEqual({ parts: [{ text: "System" }] });
        expect(body.contents[0].parts).toEqual([
          { text: "What is in this image?" },
          { inlineData: { mimeType: "image/png", data: png } },
        ]);
      }
      expect(String(init.body)).not.toContain(MEDIA_REFERENCE_PREFIX);
    },
  );
  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s rejects undeclared image capability before any HTTP request",
    async (provider) => {
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      await expect(
        (async () => {
          for await (const chunk of getProvider(provider).streamChat(
            { ...connection(provider), supportsImages: false },
            request,
            new AbortController().signal,
          ))
            void chunk;
        })(),
      ).rejects.toMatchObject({ code: "IMAGE_UNSUPPORTED" });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("rejects unresolved media references and remote image URLs rather than omitting images", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    for (const url of [
      MEDIA_REFERENCE_PREFIX + "missing",
      "https://example.test/private.png",
      "data:image/svg+xml;base64,PHN2Zz4=",
    ]) {
      await expect(
        (async () => {
          for await (const chunk of getProvider("openai").streamChat(
            connection(),
            {
              ...request,
              messages: [
                {
                  role: "user",
                  content: [{ type: "image_url", image_url: { url } }],
                },
              ],
            },
            new AbortController().signal,
          ))
            void chunk;
        })(),
      ).rejects.toMatchObject({ code: "MEDIA_FORMAT" });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("chat attachments", () => {
  it("keeps DeepSeek request context and the image in the same user turn", async () => {
    await seed();
    await repository.saveConnection({
      ...connection(),
      baseUrl: "https://api.deepseek.com/v1",
    });
    const picture = await imageAttachment();
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).messages.at(-1)).toMatchObject({
        role: "user",
        content: [
          { type: "text", text: expect.stringContaining("【本轮用户消息】") },
          { type: "text", text: expect.stringContaining("看看这张图") },
          { type: "image_url", image_url: { url: imageUrl } },
        ],
      });
      return response();
    });
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "看看这张图", { attachments: [picture] });
    expect(fetcher).toHaveBeenCalledOnce();
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });

  it("unlimited default sends long persona memory with all four current pictures", async () => {
    await seed();
    const memory = "忆".repeat(16000);
    await repository.savePersona({
      ...persona,
      systemPrompt: "设".repeat(5000),
      memory,
      maxOutputTokens: 204800,
    });
    const pictures = await Promise.all(
      Array.from({ length: 4 }, (_, index) => imageAttachment(index)),
    );
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "看看这些图片", { attachments: pictures });
    expect(fetcher).toHaveBeenCalledOnce();
    const body = JSON.parse(
      String(
        (fetcher.mock.calls as unknown as [string, RequestInit][])[0]![1].body,
      ),
    );
    expect(body.messages[0].content.includes(memory)).toBe(true);
    expect(
      body.messages
        .at(-1)
        .content.filter((part: { type: string }) => part.type === "image_url"),
    ).toHaveLength(4);
    expect(body).not.toHaveProperty("max_tokens");
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });

  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s sends photos and stickers when the stored Blob has lost its MIME type",
    async (provider) => {
      await seed();
      await repository.saveConnection(connection(provider));
      const image = await imageAttachment();
      const record = (await repository.getMedia(image.id))!;
      await db.media.update(image.id, { blob: new Blob([record.blob]) });
      const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
        init.method === "GET"
          ? new Response(JSON.stringify({ max_output_tokens: 131072 }), {
              headers: { "Content-Type": "application/json" },
            })
          : response(provider),
      );
      vi.stubGlobal("fetch", fetcher);

      await sendMessage(chat, "看这张图片", { attachments: [image] });
      await sendMessage(chat, "", {
        attachments: [{ ...image, kind: "sticker" }],
      });

      const generations = fetcher.mock.calls.filter(
        ([, init]) => init.method === "POST",
      );
      expect(generations).toHaveLength(2);
      for (const [, init] of generations) {
        expect(String(init.body)).toContain(png);
        expect(String(init.body)).toContain("image/png");
        expect(String(init.body)).not.toContain("data:;base64,");
      }
      expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
    },
  );

  it("an old connection without an image switch sends an image before initialization normalization", async () => {
    await seed();
    await db.ai_connections
      .where("id")
      .equals("connection")
      .modify((item) => {
        delete item.supportsImages;
      });
    const picture = await imageAttachment();
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "看看这张图片", { attachments: [picture] });
    expect(fetcher).toHaveBeenCalledOnce();
    const init = (
      fetcher.mock.calls as unknown as [string, RequestInit][]
    )[0]![1];
    expect(String(init.body)).toContain(png);
    expect(String(init.body)).toContain('"type":"image_url"');
  });

  it("unlimited context preserves earlier pictures and all four current pictures", async () => {
    await seed();
    const selected = await Promise.all(
      Array.from({ length: 4 }, (_, index) => imageAttachment(index)),
    );
    await db.messages.put({
      ...imageMessage("old"),
      attachments: [await imageAttachment(4), await imageAttachment(5)],
    });
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "These four", { attachments: selected });
    const body = JSON.parse(
      String(
        (fetcher.mock.calls as unknown as [string, RequestInit][])[0]![1].body,
      ),
    );
    const images = body.messages.flatMap(
      (message: ChatRequest["messages"][number]) =>
        typeof message.content === "string"
          ? []
          : message.content.filter((part) => part.type === "image_url"),
    );
    expect(images).toHaveLength(6);
    expect(
      new Set(
        images.map(
          (part: { image_url: { url: string } }) => part.image_url.url,
        ),
      ).size,
    ).toBe(6);
    expect(
      (await repository.messages(chat.id)).find(
        (item) => item.content === "These four",
      )?.attachments,
    ).toEqual(selected);
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });
  it("pins send media synchronously while startup is still awaiting settings", async () => {
    await seed();
    const image = await imageAttachment();
    const settings = await repository.getSettings();
    let release!: (value: typeof settings) => void;
    const pending = new Promise<typeof settings>((resolve) => {
      release = resolve;
    });
    vi.spyOn(repository, "getSettings").mockImplementationOnce(() => pending);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response()),
    );
    const sending = sendMessage(chat, "", { attachments: [image] });
    await repository.cleanupMedia([image.id]);
    expect(await repository.getMedia(image.id)).toBeDefined();
    release(settings);
    await sending;
    expect((await repository.messages(chat.id)).at(-1)?.status).toBe("sent");
  });
  it("persists an image-only bubble, sends actual bytes, and retries the original attachments", async () => {
    await seed();
    const image = await imageAttachment();
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "", { attachments: [image] });
    const saved = await repository.messages(chat.id);
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({ status: "sent" });
    expect(saved[0]).toMatchObject({ content: "", attachments: [image] });
    expect(
      String(
        (fetcher.mock.calls as unknown as [string, RequestInit][])[0]![1].body,
      ),
    ).toContain(imageUrl);
    await retryMessage(chat, saved[1]!);
    expect(
      String(
        (fetcher.mock.calls as unknown as [string, RequestInit][])[1]![1].body,
      ),
    ).toContain(imageUrl);
    expect(
      (await repository.messages(chat.id)).filter(
        (item) => item.senderType === "user",
      ),
    ).toHaveLength(1);
  });
  it("rejects a new photo on a text connection without saving a misleading bubble", async () => {
    await seed(false);
    const image = await imageAttachment();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      sendMessage(chat, "", { attachments: [image] }),
    ).rejects.toMatchObject({ code: "IMAGE_UNSUPPORTED" });
    expect(await db.messages.count()).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["1699325162358.png", "开心"])(
    "rejects sticker %s on a text connection instead of sending its filename as meaning",
    async (name) => {
      await seed(false);
      const image = await importedSticker(name);
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      await expect(
        sendMessage(chat, "", { attachments: [image] }),
      ).rejects.toMatchObject({ code: "IMAGE_UNSUPPORTED" });
      expect(await db.messages.count()).toBe(0);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it.each(["openai", "anthropic", "gemini"] as const)(
    "%s sends image bytes for a numeric-named imported sticker and retries the same image",
    async (provider) => {
      await seed();
      await repository.saveConnection(connection(provider));
      const image = await importedSticker("1699325162358.png");
      const sticker = await repository.addSticker(image, image.name);
      const selected = { ...image, name: sticker.name };
      const fetcher = vi.fn(async (_url: string, init: RequestInit) =>
        init.method === "GET"
          ? new Response(JSON.stringify({ max_output_tokens: 131072 }), {
              headers: { "Content-Type": "application/json" },
            })
          : response(provider),
      );
      vi.stubGlobal("fetch", fetcher);
      await sendMessage(chat, "", { attachments: [selected] });
      const saved = await repository.messages(chat.id);
      expect(saved[0]!.attachments).toEqual([selected]);
      await retryMessage(chat, saved[1]!);
      const generations = fetcher.mock.calls.filter(
        ([, init]) => init.method === "POST",
      );
      expect(generations).toHaveLength(2);
      for (const [, init] of generations) {
        const body = JSON.parse(String(init.body));
        const messageParts =
          provider === "gemini"
            ? body.contents.at(-1).parts
            : body.messages.at(-1).content;
        expect(messageParts).toContainEqual(
          provider === "gemini"
            ? {
                text: "[表情]",
              }
            : {
                type: "text",
                text: "[表情]",
              },
        );
        const system =
          provider === "gemini"
            ? body.systemInstruction.parts
                .map((part: { text: string }) => part.text)
                .join("\n")
            : provider === "anthropic"
              ? body.system
              : body.messages[0].content;
        expect(system).toContain(
          `1. user | ${buildMessageTimeContext(saved[0]!.createdAt)}`,
        );
        expect(JSON.stringify(messageParts)).not.toContain("内部消息时间索引");
        if (provider === "openai")
          expect(body.messages.at(-1).content).toContainEqual({
            type: "image_url",
            image_url: { url: imageUrl },
          });
        else if (provider === "anthropic")
          expect(body.messages.at(-1).content).toContainEqual({
            type: "image",
            source: { type: "base64", media_type: "image/png", data: png },
          });
        else
          expect(body.contents.at(-1).parts).toContainEqual({
            inlineData: { mimeType: "image/png", data: png },
          });
        expect(String(init.body)).not.toContain(selected.id);
        expect(String(init.body)).not.toContain("1699325162358");
        expect(String(init.body)).not.toContain(MEDIA_REFERENCE_PREFIX);
      }
    },
  );
  it("sends a numeric-named GIF sticker as actual still-image bytes while retaining the animated file", async () => {
    await seed();
    const image = await importedSticker("1699325162358.gif", "image/gif", gif);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      imageUrl,
    );
    const fetcher = vi.fn(async () => response());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "", { attachments: [image] });
    const body = JSON.parse(
      String(
        (fetcher.mock.calls as unknown as [string, RequestInit][])[0]![1].body,
      ),
    );
    expect(body.messages.at(-1).content).toContainEqual({
      type: "image_url",
      image_url: { url: imageUrl },
    });
    expect(JSON.stringify(body)).not.toContain("1699325162358");
    expect(await blobDataUrl((await repository.getMedia(image.id))!.blob)).toBe(
      `data:image/gif;base64,${gif}`,
    );
  });
  it("preflights stickers against every selected group member before saving or calling any provider", async () => {
    await seed();
    await repository.saveConnection({
      ...connection(),
      id: "text",
      apiKeyRef: "text-key",
      supportsImages: false,
    });
    await credentials.set("text-key", "private-text-test-key");
    await repository.savePersona({
      ...persona,
      id: "text-persona",
      name: "Text",
      connectionId: "text",
    });
    await repository.saveSpace(
      {
        id: "space",
        name: "Group",
        description: "",
        icon: "",
        color: "#888888",
        groupPrompt: "Discuss",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        maxOutputTokens: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      [
        {
          spaceId: "space",
          personaId: "persona",
          sortOrder: 0,
          isModerator: true,
        },
        {
          spaceId: "space",
          personaId: "text-persona",
          sortOrder: 1,
          isModerator: false,
        },
      ],
    );
    const group = await repository.createConversation({
      ...chat,
      id: "group",
      kind: "group",
      personaId: undefined,
      spaceId: "space",
    });
    const image = await importedSticker("1699325162358.png");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      sendMessage(group, "", { attachments: [image] }),
    ).rejects.toMatchObject({ code: "IMAGE_UNSUPPORTED" });
    expect(await db.messages.count()).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not send a request when an attachment is missing", async () => {
    await seed();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      sendMessage(chat, "Look", { attachments: [attachment("missing")] }),
    ).rejects.toMatchObject({ code: "MEDIA_UNAVAILABLE" });
    expect(await db.messages.count()).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects duplicate attachment IDs before saving a bubble or calling a provider", async () => {
    await seed();
    const image = await imageAttachment();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      sendMessage(chat, "Look", { attachments: [image, image] }),
    ).rejects.toMatchObject({ code: "MEDIA_FORMAT" });
    expect(await db.messages.count()).toBe(0);
    expect(await repository.getMedia(image.id)).toBeDefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("retains history-disabled media until its ephemeral bubble is deleted", async () => {
    await seed();
    await repository.setSettings({ historyEnabled: false });
    const image = await imageAttachment();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response()),
    );
    await sendMessage(chat, "", { attachments: [image] });
    expect(await db.messages.count()).toBe(0);
    await repository.cleanupMedia([image.id]);
    expect(await repository.getMedia(image.id)).toBeDefined();
    const prompt = getEphemeralMessages(chat.id).find(
      (item) => item.senderType === "user",
    )!;
    await deleteMessage(chat.id, prompt.id);
    expect(await repository.getMedia(image.id)).toBeUndefined();
  });
  it("does not restore cleared ephemeral replies after cancelling an image send", async () => {
    await seed();
    await repository.setSettings({ historyEnabled: false });
    const image = await imageAttachment();
    let complete!: (value: Response) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetcher);
    const sending = sendMessage(chat, "", { attachments: [image] });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(getEphemeralMessages(chat.id)).toHaveLength(2);
    cancelAll();
    complete(response());
    await sending;
    expect(getEphemeralMessages(chat.id)).toEqual([]);
    expect(await db.messages.count()).toBe(0);
    expect(await repository.getMedia(image.id)).toBeUndefined();
  });
  it("keeps inline images returned by Gemini image models", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "画好了" },
                    { inlineData: { mimeType: "image/png", data: png } },
                  ],
                },
                finishReason: "STOP",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const chunks: import("../src/data/models").CompletionChunk[] = [];
    for await (const chunk of getProvider("gemini").streamChat(
      connection("gemini"),
      request,
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("画好了");
    expect(chunks.flatMap((chunk) => chunk.images ?? [])).toEqual([
      { mimeType: "image/png", data: png },
    ]);
  });
  it("keeps image parts returned by OpenAI-compatible image models", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    { type: "text", text: "画好了" },
                    {
                      type: "image_url",
                      image_url: { url: imageUrl },
                    },
                  ],
                },
                finish_reason: "stop",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const chunks: import("../src/data/models").CompletionChunk[] = [];
    for await (const chunk of getProvider("openai").streamChat(
      connection("openai"),
      request,
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("画好了");
    expect(chunks.flatMap((chunk) => chunk.images ?? [])).toEqual([
      { mimeType: "image/png", data: png },
    ]);
  });
  it("stores a generated picture as an assistant message attachment", async () => {
    await seed();
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        onload?: () => void;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [
                    { type: "text", text: "画好了" },
                    {
                      type: "image_url",
                      image_url: { url: imageUrl },
                    },
                  ],
                },
                finish_reason: "stop",
              },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "画一只猫");
    const reply = (await repository.messages(chat.id)).at(-1)!;
    expect(reply).toMatchObject({
      senderType: "assistant",
      status: "sent",
      content: "画好了",
    });
    expect(reply.attachments).toHaveLength(1);
    expect(reply.attachments?.[0]).toMatchObject({
      kind: "image",
      mimeType: "image/png",
    });
    expect(await repository.getMedia(reply.attachments![0]!.id)).toBeDefined();
  });
});
