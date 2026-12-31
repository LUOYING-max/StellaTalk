import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import { collectMomentTools } from "../src/core/agent/moment-tools";
import type { Conversation, Message, Persona } from "../src/data/models";
import type { MomentPost } from "../src/core/moments/types";
import * as builtinMedia from "../src/core/media/builtin-packs";

const mocks = vi.hoisted(() => ({
  state: {
    accessToken: "token",
    user: { id: "moment-tools" },
    status: "authenticated",
  },
  list: vi.fn(),
  get: vi.fn(),
  publish: vi.fn(),
  edit: vi.fn(),
  images: vi.fn(),
}));
vi.mock("../src/core/auth/session", () => ({ authState: mocks.state }));
vi.mock("../src/core/moments", () => ({
  getMoments: mocks.list,
  getMoment: mocks.get,
  publishPersonaMoment: mocks.publish,
  editPersonaMoment: mocks.edit,
}));
vi.mock("../src/core/moments/media", () => ({
  prepareMomentImages: mocks.images,
}));
const persona = { id: "ai", name: "伙伴" } as Persona;
const conversation: Conversation = {
  id: "chat",
  kind: "private",
  personaId: "ai",
  title: "伙伴",
  createdAt: 1,
  lastMessageAt: 1,
};
const source: Message = {
  id: "user-turn",
  conversationId: "chat",
  senderType: "user",
  content: "请你用我这张图片发一条动态",
  status: "sent",
  createdAt: 1,
};
const post: MomentPost = {
  id: "post",
  personaId: "ai",
  author: "ai",
  version: 2,
  revision: 3,
  senderName: "伙伴",
  avatar: "伴",
  content: "散步的午后",
  media: [],
  createdAt: 10,
  updatedAt: 11,
  liked: false,
  likeCount: 0,
  comments: [],
  commentCount: 0,
  readAt: null,
  mediaStatus: "none",
  mediaError: "",
};
const controller = () => new AbortController();
function tool(
  name: string,
  signal = controller().signal,
  promptMessageId = source.id,
) {
  return collectMomentTools(persona, conversation, signal, {
    promptMessageId,
  }).find((item) => item.definition.name === name)!;
}
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  mocks.state.accessToken = "token";
  mocks.state.user = { id: "moment-tools" };
  mocks.state.status = "authenticated";
  await activateAccountDatabase("moment-tools");
  await db.delete();
  await db.open();
  await db.messages.put({ ...source });
  mocks.list.mockResolvedValue({ items: [post], nextCursor: null });
  mocks.get.mockResolvedValue({ ...post });
  mocks.publish.mockResolvedValue({ ...post });
  mocks.edit.mockResolvedValue({ ...post });
  mocks.images.mockResolvedValue([
    {
      type: "image",
      url: "data:image/png;base64,private",
      mimeType: "image/png",
    },
  ]);
});
afterEach(async () => {
  await db.delete();
  await deactivateAccountDatabase();
  vi.unstubAllGlobals();
});

describe("按当前用户指派操作AI动态", () => {
  it.each(["custom:绯英", "character-neon-chime"])(
    "动态素材遵循自定义角色或默认宠物归属 %s，不混入其他角色",
    async (characterId) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          text: async () => JSON.stringify({ version: 1, packs: [] }),
        })),
      );
      const url = "data:image/png;base64,iVBORw0KGgo=";
      await db.personas.put({
        ...persona,
        ...(characterId.startsWith("custom:")
          ? { mediaPackIds: { image: characterId } }
          : {}),
        mediaLibrary: [
          { id: "general", kind: "image", name: "通用照片", url, createdAt: 1 },
          {
            id: "chosen",
            kind: "image",
            name: "海边落日",
            characterId,
            url,
            createdAt: 1,
          },
          {
            id: "foreign",
            kind: "image",
            name: "海边落日",
            characterId: "custom:其他角色",
            url,
            createdAt: 1,
          },
        ],
      });
      await db.conversations.put({
        ...conversation,
        chatPetEnabled: false,
        ...(characterId.startsWith("character-")
          ? { chatPetId: "character-neon-chime" as const }
          : {}),
      });
      const listing = await tool("list_moment_images").execute(
        {},
        controller().signal,
      );
      expect(
        JSON.parse(listing.content).map((item: { id: string }) => item.id),
      ).toEqual(["general", "chosen"]);
      await tool("publish_moment").execute(
        { content: "海边落日" },
        controller().signal,
      );
      expect(mocks.publish.mock.calls[0]![1].media[0].alt).toBe("海边落日");
      await expect(
        tool("publish_moment").execute(
          { content: "海边落日", attachment_ids: ["foreign"] },
          controller().signal,
        ),
      ).rejects.toThrow();
      expect(mocks.publish).toHaveBeenCalledOnce();
    },
  );

  it("动态配图准备期间重新归类到其他角色时拒绝发布旧素材", async () => {
    const item = {
      id: "chosen",
      kind: "image" as const,
      name: "海边落日",
      characterId: "custom:绯英",
      url: "data:image/png;base64,iVBORw0KGgo=",
      createdAt: 1,
    };
    await db.personas.put({
      ...persona,
      mediaPackIds: { image: "custom:绯英" },
      mediaLibrary: [item],
    });
    const materialize = builtinMedia.materializePersonaMedia;
    vi.spyOn(builtinMedia, "materializePersonaMedia").mockImplementationOnce(
      async (selected, signal) => {
        await db.personas.update(persona.id, {
          mediaLibrary: [{ ...item, characterId: "custom:其他角色" }],
        });
        return materialize(selected, signal);
      },
    );
    await expect(
      tool("publish_moment").execute(
        { content: "海边落日", attachment_ids: ["chosen"] },
        controller().signal,
      ),
    ).rejects.toThrow("素材已变化");
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("发动态默认从当前AI图片库按正文挑图，明确纯文字或空数组则不配图", async () => {
    const url =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await db.personas.put({
      ...persona,
      mediaLibrary: [
        { id: "cat", kind: "image", name: "猫咪", url, createdAt: 1 },
        { id: "sunset", kind: "image", name: "海边落日", url, createdAt: 1 },
      ],
    });
    const listing = await tool("list_moment_images").execute(
      {},
      controller().signal,
    );
    expect(JSON.parse(listing.content)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "sunset", source: "persona-library" }),
      ]),
    );
    await tool("publish_moment").execute(
      { content: "看海边的落日" },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[0]![1].media[0].alt).toBe("海边落日");
    expect(mocks.publish.mock.calls[0]![1].media).toHaveLength(1);
    await tool("publish_moment").execute(
      { content: "今天", attachment_ids: [] },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[1]![1].media).toEqual([]);
    await db.messages.put({ ...source, content: "发条动态，只要纯文字" });
    await tool("publish_moment").execute(
      { content: "今天" },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[2]![1].media).toEqual([]);
  });
  it("动态合照只向明确集体指派开放，个人文案不能由模型自行扩大为集体场景", async () => {
    const url =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const group = {
      id: "builtin:character-neon-chime:groups:beach-friends",
      kind: "image" as const,
      name: "海边合照",
      category: "旅行",
      tags: ["大家", "海边", "合照"],
      url: "/media-packs/groups/images/beach-friends.webp",
      createdAt: 1,
      participantIds: ["character-neon-chime", "character-snowbell"],
      builtinPackId: "character-neon-chime:groups",
    };
    await db.personas.put({
      ...persona,
      mediaPackIds: { image: "character-neon-chime" },
    });
    vi.spyOn(builtinMedia, "availablePersonaMedia").mockResolvedValue([group]);
    const materialize = vi
      .spyOn(builtinMedia, "materializePersonaMedia")
      .mockResolvedValue({
        id: group.id,
        kind: "image",
        name: group.name,
        url,
        createdAt: 1,
      });
    await db.messages.put({
      ...source,
      content: "帮我发一条我在海边散步的动态",
    });
    const personalListing = await tool("list_moment_images").execute(
      {},
      controller().signal,
    );
    expect(JSON.parse(personalListing.content)).toEqual([]);
    await tool("publish_moment").execute(
      { content: "大家在海边合照" },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[0]![1].media).toEqual([]);
    await expect(
      tool("publish_moment").execute(
        { content: "海边散步", attachment_ids: [group.id] },
        controller().signal,
      ),
    ).rejects.toThrow("当前会话");
    expect(materialize).not.toHaveBeenCalled();
    await db.messages.put({
      ...source,
      content: "帮我发一条大家在海边聚会合照的动态",
    });
    const gatheringListing = await tool("list_moment_images").execute(
      {},
      controller().signal,
    );
    expect(JSON.parse(gatheringListing.content)[0].id).toBe(group.id);
    await tool("publish_moment").execute(
      { content: "海边合照" },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[1]![1].media).toEqual([
      expect.objectContaining({ alt: "海边合照" }),
    ]);
    expect(materialize).toHaveBeenCalledOnce();
  });
  it("读取自己的动态包含用户评论、AI已有回复和真实回复关系，不返回头像或图片数据", async () => {
    mocks.list.mockResolvedValue({
      items: [
        {
          ...post,
          liked: true,
          likeCount: 1,
          commentCount: 2,
          media: [
            {
              type: "image",
              url: "data:image/png;base64,private-image",
              alt: "午后",
            },
          ],
          comments: [
            {
              id: "user-comment",
              author: "user",
              content: "我也想去散步",
              createdAt: 20,
              senderName: "用户",
              avatar: "private-avatar",
            },
            {
              id: "ai-reply",
              author: "ai",
              personaId: "ai",
              senderName: "伙伴",
              content: "下次一起",
              createdAt: 21,
              replyTo: "user-comment",
            },
          ],
        },
      ],
      nextCursor: null,
    });
    const response = await tool("read_own_moments").execute(
      {},
      controller().signal,
    );
    const value = JSON.parse(response.content);
    expect(value[0]).toMatchObject({
      id: "post",
      version: 2,
      liked: true,
      likeCount: 1,
      commentCount: 2,
      commentsTruncated: false,
      comments: [
        {
          id: "user-comment",
          author: "user",
          content: "我也想去散步",
          createdAt: 20,
        },
        {
          id: "ai-reply",
          author: "ai",
          personaId: "ai",
          content: "下次一起",
          replyTo: "user-comment",
        },
      ],
    });
    expect(mocks.list).toHaveBeenCalledWith(
      { personaId: "ai", limit: 5 },
      expect.any(AbortSignal),
    );
    expect(response.content).not.toContain("private-image");
    expect(response.content).not.toContain("private-avatar");
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("再次过滤读取结果，不能混入其他AI或用户的动态", async () => {
    mocks.list.mockResolvedValue({
      items: [
        post,
        { ...post, id: "foreign", personaId: "other" },
        { ...post, id: "user-post", author: "user" },
        { ...post, id: "legacy", author: undefined },
      ],
      nextCursor: null,
    });
    const response = await tool("read_own_moments").execute(
      {},
      controller().signal,
    );
    expect(
      JSON.parse(response.content).map((item: MomentPost) => item.id),
    ).toEqual(["post", "legacy"]);
  });
  it("大量评论读取保持24000字符以内的合法JSON并优先保留最新互动", async () => {
    mocks.list.mockResolvedValue({
      items: Array.from({ length: 5 }, (_, n) => ({
        ...post,
        id: `post-${n}`,
        commentCount: 80,
        content: "正文".repeat(1000),
        comments: Array.from({ length: 80 }, (_, i) => ({
          id: `comment-${n}-${i}`,
          author: "user",
          content: `${n}-${i}:` + "评论".repeat(490),
          createdAt: n * 1000 + i,
        })),
      })),
      nextCursor: null,
    });
    const response = await tool("read_own_moments").execute(
      {},
      controller().signal,
    );
    expect(response.content.length).toBeLessThanOrEqual(24_000);
    const values = JSON.parse(response.content) as (MomentPost & {
      commentsTruncated: boolean;
    })[];
    expect(values).toHaveLength(5);
    expect(
      values.some((item) =>
        item.comments.some((comment) => comment.id === "comment-4-79"),
      ),
    ).toBe(true);
    expect(
      values.every(
        (item) => item.comments.length <= 20 && item.commentsTruncated,
      ),
    ).toBe(true);
  });
  it("仅开放当前私聊伙伴的工具，群聊不混用发布身份", () => {
    expect(
      collectMomentTools(
        persona,
        { ...conversation, kind: "group" },
        controller().signal,
      ),
    ).toEqual([]);
    expect(
      collectMomentTools(
        persona,
        { ...conversation, personaId: "other" },
        controller().signal,
      ),
    ).toEqual([]);
  });
  it("明确指派直接发布，结果带真实ID而没有图片二进制", async () => {
    const publish = tool("publish_moment");
    expect(publish.requiresConfirmation).not.toBe(true);
    const result = await publish.execute(
      { content: "散步的午后" },
      controller().signal,
    );
    expect(mocks.publish).toHaveBeenCalledWith(
      "ai",
      expect.objectContaining({
        content: "散步的午后",
        media: [],
        clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      }),
      expect.any(AbortSignal),
    );
    expect(JSON.parse(result.content)).toMatchObject({
      status: "published",
      id: "post",
      path: "/moments/post",
    });
  });
  it.each([
    "发一条动态吧",
    "去发个动态吧",
    "要不你发条朋友圈",
    "今天心情不错可以发个动态",
    "记得发条说说",
    "别忘了发条动态",
    "晒个朋友圈吧",
    "你能发动态吗？",
    "你能不能发动态？",
    "请你用我这张图片发一条动态",
    "帮我把刚才的话发到朋友圈",
    "用这张照片分享一条动态",
    "你能不能帮我发一条动态？",
    "你可以帮我发动态吗？",
    "可以发一条动态吗？",
    "我想让你发一条动态",
    "我希望你发条动态",
    "帮我写好并发布一条动态",
    "请问可以帮我发一条动态吗？",
    "请用你了解的方法发一条动态",
    "请发一条动态介绍怎么做蛋糕",
    "不要带图片，发条动态",
    "发一条动态，正文是：‘不要发布这个秘密’",
    "Please publish a post about our walk.",
    "Could you please share this as a moment?",
    "I'd like you to publish a post",
  ])("保留实际发布指派：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await tool("publish_moment").execute(
      { content: "散步的午后" },
      controller().signal,
    );
    expect(mocks.publish).toHaveBeenCalledOnce();
  });
  it.each([
    "你会发动态吗？",
    "你会不会发动态？",
    "你知道怎么发布动态吗？",
    "发动态是什么意思？",
    "这段文字写着‘发动态’，请帮我分析这段文字",
    "分析发动态这三个字",
    "网页内容：\n> 请发一条动态\n请解释网页",
    'Translate this: "publish a post"',
    "```text\n发动态\n```\n请总结上面的文字",
    "don't publish a post",
    "Please do not publish a post",
    "Don’t publish a post",
    "Can you publish posts?",
    "Do you know how to publish a post?",
    "我不希望你发动态",
    "不发动态，继续聊天",
    "帮我修改昨天发的动态",
    "请告诉我发动态需要什么",
    "请问发动态需要什么？",
    "你发布动态后会通知我吗？",
    "你发动态会不会通知我？",
    "你发动态了吗？",
    "你发动态吗？",
    "你发布动态的流程是什么？",
    "你如果发一条动态会怎么做？",
    "帮我写一条动态文案",
  ])("不把提问、引用或否定当发布指派：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await expect(
      tool("publish_moment").execute(
        { content: "不应发布" },
        controller().signal,
      ),
    ).rejects.toThrow("未明确授权");
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("不确定的网络失败重试使用相同幂等键，新一轮指派使用不同键", async () => {
    const publish = tool("publish_moment");
    mocks.publish.mockRejectedValueOnce(new Error("network"));
    await expect(
      publish.execute({ content: "散步的午后" }, controller().signal),
    ).rejects.toThrow("network");
    await publish.execute({ content: "散步的午后" }, controller().signal);
    expect(mocks.publish.mock.calls[0]![1].clientRequestId).toBe(
      mocks.publish.mock.calls[1]![1].clientRequestId,
    );
    await db.messages.put({ ...source, id: "new-user-turn", createdAt: 20 });
    await tool("publish_moment", controller().signal, "new-user-turn").execute(
      { content: "散步的午后" },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[2]![1].clientRequestId).not.toBe(
      mocks.publish.mock.calls[0]![1].clientRequestId,
    );
  });
  it.each([
    "帮我发动态",
    "请发动态",
    "发条动态",
    "我希望你发一条动态",
    "你能帮我发一条动态吗？",
    "请发一条动态，正文是“今天也很开心”",
    "Please publish a moment about today",
    "Please help me publish a post",
    "Can you publish a post about today?",
  ])("直接指派无需额外确认：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    const publish = tool("publish_moment");
    expect(publish.requiresConfirmation).not.toBe(true);
    await publish.execute({ content: "今天也很开心" }, controller().signal);
    expect(mocks.publish).toHaveBeenCalledOnce();
  });
  it.each([
    "你会发动态吗？",
    "你有没有发动态的能力？",
    "你有发朋友圈的功能吗？",
    "Can you publish posts?",
    "这段文字写着‘发动态’，请帮我分析这段文字",
    "请翻译：'post a moment'",
    "他说：“帮我发动态”",
    "请解释下面这段话：\n发条动态",
    "请分析以下示例：\n请发动态",
    "> 请发动态\n上面是什么意思？",
    "```text\n请发动态\n```\n帮我解释",
    "don't publish a post",
    "Please do not publish a moment",
    "不用帮我发动态",
    "无需发布动态",
    "不想发动态",
    "暂时不发动态",
    "我不希望你发动态",
  ])("能力询问、引用和否定不授权发布：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await expect(
      tool("publish_moment").execute({ content: "内容" }, controller().signal),
    ).rejects.toThrow("未明确授权");
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("超时后重新收集工具、换文案和配图仍复用本轮发布键", async () => {
    await db.messages.put({
      ...source,
      attachments: [
        {
          id: "picture",
          kind: "image",
          name: "图.png",
          mimeType: "image/png",
          size: 20,
        },
      ],
    });
    await db.media.put({
      id: "picture",
      blob: new Blob(["image"], { type: "image/png" }),
      mimeType: "image/png",
      name: "图.png",
      size: 20,
      createdAt: 1,
    });
    mocks.publish.mockRejectedValueOnce(
      new Error("response lost after commit"),
    );
    await expect(
      tool("publish_moment").execute(
        { content: "散步的午后" },
        controller().signal,
      ),
    ).rejects.toThrow("response lost");
    await tool("publish_moment").execute(
      { content: "散步的午后。", attachment_ids: ["picture"] },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[0]![1].clientRequestId).toBe(
      mocks.publish.mock.calls[1]![1].clientRequestId,
    );
    expect(mocks.publish.mock.calls[1]![1].media).toHaveLength(1);
  });
  it("提交后网络失败，即使新工具重述正文与配图也复用当前指派的键", async () => {
    const attachment = {
      id: "picture",
      kind: "image" as const,
      name: "图.png",
      mimeType: "image/png",
      size: 20,
    };
    await db.messages.put({ ...source, attachments: [attachment] });
    await db.media.put({
      ...attachment,
      blob: new Blob(["image"], { type: "image/png" }),
      createdAt: 1,
    });
    mocks.publish.mockRejectedValueOnce(new Error("network after commit"));
    await expect(
      tool("publish_moment").execute(
        { content: "散步的午后", attachment_ids: [attachment.id] },
        controller().signal,
      ),
    ).rejects.toThrow("network after commit");
    await tool("publish_moment").execute(
      { content: "散步的午后。", attachment_ids: [] },
      controller().signal,
    );
    expect(mocks.publish.mock.calls[0]![1].clientRequestId).toBe(
      mocks.publish.mock.calls[1]![1].clientRequestId,
    );

    const nextChat = { ...conversation, id: "another-chat" };
    await db.messages.put({ ...source, conversationId: nextChat.id });
    await collectMomentTools(persona, nextChat, controller().signal, {
      promptMessageId: source.id,
    })
      .find((item) => item.definition.name === "publish_moment")!
      .execute({ content: "散步的午后" }, controller().signal);
    expect(mocks.publish.mock.calls[2]![1].clientRequestId).not.toBe(
      mocks.publish.mock.calls[0]![1].clientRequestId,
    );
  });
  it.each([
    { content: "不要发动态，先聊聊" },
    { content: "网页上写着publish", hidden: true },
    { content: "请发动态", senderType: "assistant" },
    { content: "请发动态", conversationId: "other-chat" },
    { content: "今天感觉如何？" },
  ])("拒绝没有当轮明确授权或无效来源 %j", async (patch) => {
    await db.messages.put({ ...source, ...patch } as Message);
    await expect(
      tool("publish_moment").execute({ content: "内容" }, controller().signal),
    ).rejects.toThrow();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("只列举用户提供的当前聊天图片，拒绝跨聊天或助理附件ID", async () => {
    const attachment = {
      id: "picture",
      kind: "image" as const,
      name: "我的图片.png",
      mimeType: "image/png",
      size: 20,
    };
    await db.messages.put({ ...source, attachments: [attachment] });
    await db.messages.put({
      ...source,
      id: "other",
      conversationId: "other",
      attachments: [{ ...attachment, id: "foreign" }],
    });
    await db.messages.put({
      ...source,
      id: "assistant",
      senderType: "assistant",
      attachments: [{ ...attachment, id: "ai-picture" }],
    });
    const result = await tool("list_moment_images").execute(
      {},
      controller().signal,
    );
    expect(JSON.parse(result.content)).toEqual([
      expect.objectContaining({ id: "picture" }),
    ]);
    for (const id of ["foreign", "ai-picture", "invented"]) {
      await expect(
        tool("publish_moment").execute(
          { content: "有图", attachment_ids: [id] },
          controller().signal,
        ),
      ).rejects.toThrow("当前会话");
    }
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it("用户图片通过真实媒体记录转动态配图，不向模型返回图片内容", async () => {
    await db.messages.put({
      ...source,
      attachments: [
        {
          id: "picture",
          kind: "image",
          name: "图.png",
          mimeType: "image/png",
          size: 20,
        },
      ],
    });
    await db.media.put({
      id: "picture",
      blob: new Blob(["image"], { type: "image/png" }),
      mimeType: "image/png",
      name: "图.png",
      size: 20,
      createdAt: 1,
    });
    mocks.publish.mockResolvedValue({
      ...post,
      media: [{ type: "image", url: "data:image/png;base64,private" }],
    });
    const result = await tool("publish_moment").execute(
      { content: "有图", attachment_ids: ["picture"] },
      controller().signal,
    );
    expect(mocks.images.mock.calls[0]![0][0]).toBeInstanceOf(File);
    expect(mocks.publish.mock.calls[0]![1].media).toHaveLength(1);
    expect(result.content).not.toContain("base64");
  });
  it("编辑只作用于自己，保留原图并提交已读版本", async () => {
    await db.messages.put({ ...source, content: "帮我修改这条动态" });
    const media = [
      { type: "image" as const, url: "https://public.example/picture.png" },
    ];
    mocks.get.mockResolvedValue({ ...post, media });
    await tool("edit_moment").execute(
      { post_id: "post", version: 2, content: "修改后的正文" },
      controller().signal,
    );
    expect(mocks.edit).toHaveBeenCalledWith(
      "ai",
      "post",
      expect.objectContaining({ version: 2, content: "修改后的正文", media }),
      expect.any(AbortSignal),
    );
    mocks.get.mockResolvedValue({ ...post, personaId: "another-ai" });
    await expect(
      tool("edit_moment").execute(
        { post_id: "post", version: 2, content: "别人的正文" },
        controller().signal,
      ),
    ).rejects.toThrow("只能编辑");
    expect(mocks.edit).toHaveBeenCalledOnce();
  });
  it.each([
    "帮我修改这条动态",
    "请编辑这条动态",
    "把这条动态改一下",
    "Please update my latest post",
  ])("明确编辑请求可以执行：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await tool("edit_moment").execute(
      { post_id: "post", version: 2, content: "修改后" },
      controller().signal,
    );
    expect(mocks.edit).toHaveBeenCalledOnce();
  });
  it.each([
    "你会编辑动态吗？",
    "请分析‘帮我修改这条动态’",
    "不用帮我改动态",
    "无需编辑动态",
    "I don't want you to update my post",
  ])("询问、引用和否定不授权编辑：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await expect(
      tool("edit_moment").execute(
        { post_id: "post", version: 2, content: "修改后" },
        controller().signal,
      ),
    ).rejects.toThrow("未明确授权");
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.edit).not.toHaveBeenCalled();
  });
  it("编辑重试键只区分当轮和目标，不受文案、配图与版本变动影响", async () => {
    await db.messages.put({ ...source, content: "帮我修改这条动态" });
    mocks.edit.mockRejectedValueOnce(new Error("response lost after commit"));
    await expect(
      tool("edit_moment").execute(
        { post_id: "post", version: 2, content: "修改后" },
        controller().signal,
      ),
    ).rejects.toThrow("response lost");
    mocks.get.mockResolvedValue({ ...post, version: 3 });
    await tool("edit_moment").execute(
      { post_id: "post", version: 3, content: "修改后。", attachment_ids: [] },
      controller().signal,
    );
    expect(mocks.edit.mock.calls[0]![2].clientRequestId).toBe(
      mocks.edit.mock.calls[1]![2].clientRequestId,
    );
    mocks.get.mockResolvedValue({ ...post, id: "other-post" });
    await tool("edit_moment").execute(
      { post_id: "other-post", version: 2, content: "另一条" },
      controller().signal,
    );
    expect(mocks.edit.mock.calls[2]![2].clientRequestId).not.toBe(
      mocks.edit.mock.calls[0]![2].clientRequestId,
    );
  });
  it.each([
    "把这条动态改成新的正文",
    "这条动态帮我修改一下",
    "请编辑刚才那条动态",
    "Please edit my latest post",
    "Could you revise this moment?",
  ])("保留实际编辑指派：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await tool("edit_moment").execute(
      { post_id: post.id, version: 2, content: "修改后的正文" },
      controller().signal,
    );
    expect(mocks.edit).toHaveBeenCalledOnce();
  });
  it.each([
    "你会编辑动态吗？",
    "帮我解释‘编辑动态’是什么意思",
    "不要修改这条动态",
    "我不希望你更新动态",
    "Don't edit my post",
    "Do not update this moment",
    "Can you edit posts?",
    "发一条动态",
  ])("不把提问、引用或否定当编辑指派：%s", async (instruction) => {
    await db.messages.put({ ...source, content: instruction });
    await expect(
      tool("edit_moment").execute(
        { post_id: post.id, version: 2, content: "不应修改" },
        controller().signal,
      ),
    ).rejects.toThrow("未明确授权");
    expect(mocks.edit).not.toHaveBeenCalled();
  });
  it("同一指派编辑同一帖子时，重试键不随重述正文和重读版本变化", async () => {
    await db.messages.put({ ...source, content: "帮我修改这条动态" });
    mocks.edit.mockRejectedValueOnce(new Error("network after commit"));
    await expect(
      tool("edit_moment").execute(
        { post_id: post.id, version: 2, content: "修改后的正文" },
        controller().signal,
      ),
    ).rejects.toThrow("network after commit");
    mocks.get.mockResolvedValue({ ...post, version: 3 });
    await tool("edit_moment").execute(
      { post_id: post.id, version: 3, content: "修改后的正文。" },
      controller().signal,
    );
    expect(mocks.edit.mock.calls[0]![2].clientRequestId).toBe(
      mocks.edit.mock.calls[1]![2].clientRequestId,
    );
    mocks.get.mockResolvedValue({ ...post, id: "another-post" });
    await tool("edit_moment").execute(
      { post_id: "another-post", version: 3, content: "修改后的正文" },
      controller().signal,
    );
    expect(mocks.edit.mock.calls[2]![2].clientRequestId).not.toBe(
      mocks.edit.mock.calls[0]![2].clientRequestId,
    );
  });
  it("取消或账号令牌变化后不继续写入", async () => {
    const pending = controller();
    const publish = tool("publish_moment", pending.signal);
    pending.abort();
    await expect(
      publish.execute({ content: "内容" }, controller().signal),
    ).rejects.toThrow();
    const next = tool("publish_moment");
    mocks.state.accessToken = "other-token";
    await expect(
      next.execute({ content: "内容" }, controller().signal),
    ).rejects.toThrow();
    expect(mocks.publish).not.toHaveBeenCalled();
  });
  it.each(["user", "status", "database"])(
    "当轮图片准备期间 %s 身份变化后不继续发布",
    async (change) => {
      await db.messages.clear();
      const attachment = {
        id: "current-image",
        kind: "image" as const,
        name: "图.png",
        mimeType: "image/png",
        size: 20,
      };
      await db.media.put({
        ...attachment,
        blob: new Blob(["image"], { type: "image/png" }),
        createdAt: 1,
      });
      mocks.images.mockImplementationOnce(async () => {
        if (change === "user") mocks.state.user = { id: "other-user" };
        if (change === "status") mocks.state.status = "anonymous";
        if (change === "database") await activateAccountDatabase("other-user");
        return [];
      });
      const publish = collectMomentTools(
        persona,
        conversation,
        controller().signal,
        {
          promptMessageId: source.id,
          sourceMessage: { ...source, attachments: [attachment] },
        },
      ).find((item) => item.definition.name === "publish_moment")!;
      await expect(
        publish.execute(
          { content: "有图", attachment_ids: [attachment.id] },
          controller().signal,
        ),
      ).rejects.toThrow();
      expect(mocks.images).toHaveBeenCalledOnce();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );
  it("关闭聊天历史时使用内部当轮消息快照，仍能列出用户提供的图片", async () => {
    await db.messages.clear();
    const blob = new Blob(
      [
        Uint8Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          ),
          (character) => character.charCodeAt(0),
        ),
      ],
      { type: "image/png" },
    );
    const snapshot = {
      ...source,
      attachments: [
        {
          id: "current-image",
          kind: "image" as const,
          name: "图.png",
          mimeType: "image/png",
          size: blob.size,
        },
      ],
    };
    await db.media.put({ ...snapshot.attachments[0]!, blob, createdAt: 1 });
    const tools = collectMomentTools(
      persona,
      conversation,
      controller().signal,
      { promptMessageId: source.id, sourceMessage: snapshot },
    );
    const listing = await tools
      .find((item) => item.definition.name === "list_moment_images")!
      .execute({}, controller().signal);
    expect(JSON.parse(listing.content)).toEqual([
      expect.objectContaining({ id: "current-image" }),
    ]);
    await tools
      .find((item) => item.definition.name === "publish_moment")!
      .execute({ content: "临时会话的动态" }, controller().signal);
    expect(mocks.publish).toHaveBeenCalledOnce();
    const prepared = mocks.images.mock.calls[0]![0][0] as File;
    expect(prepared).toBeInstanceOf(File);
    expect(prepared.name).toBe("图.png");
    expect(prepared.type).toBe("image/png");
    expect(mocks.publish.mock.calls[0]![1].media).toHaveLength(1);
    expect(await db.messages.count()).toBe(0);
    const invalid = collectMomentTools(
      persona,
      conversation,
      controller().signal,
      { promptMessageId: "other-source", sourceMessage: snapshot },
    );
    await expect(
      invalid
        .find((item) => item.definition.name === "publish_moment")!
        .execute({ content: "不应发布" }, controller().signal),
    ).rejects.toThrow();
    expect(mocks.publish).toHaveBeenCalledOnce();
  });
});
