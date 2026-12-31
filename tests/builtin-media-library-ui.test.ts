import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PersonaMediaLibrary from "../src/components/PersonaMediaLibrary.vue";
import type { Conversation, Persona, PersonaMedia } from "../src/data/models";
import {
  CONVERSATION_PET_MEDIA_PACK_ID,
  BUILTIN_MEDIA_CHARACTERS,
  type BuiltinMediaManifest,
} from "../src/core/media/builtin-packs";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  pack: vi.fn(),
  refresh: vi.fn(),
  notify: vi.fn(),
  load: vi.fn(),
}));
vi.mock("../src/core/account/private-vault", () => ({
  saveLocalPersonaMediaLibrary: mocks.save,
  saveLocalPersonaMediaPack: mocks.pack,
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => ({ refresh: mocks.refresh, notify: mocks.notify }),
}));
vi.mock("../src/core/media/builtin-packs", async (original) => ({
  ...(await original<typeof import("../src/core/media/builtin-packs")>()),
  loadBuiltinMediaManifest: mocks.load,
}));
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const persona: Persona = {
  id: "ui-partner",
  name: "伙伴",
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
  mediaPackIds: { image: "character-neon-chime", sticker: "character-snowbell" },
  mediaLibrary: [
    {
      id: "local",
      kind: "image",
      name: "本机猫咪",
      characterId: "character-neon-chime",
      url: png,
      createdAt: 1,
    },
  ],
};
const automaticPersona: Persona = { ...persona, mediaPackIds: undefined };
type MediaConversation = Pick<
  Conversation,
  "id" | "kind" | "personaId" | "chatPetId"
>;
const conversation: MediaConversation = {
  id: "ui-private-chat",
  kind: "private",
  personaId: persona.id,
  chatPetId: "character-neon-chime",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockResolvedValue({
    version: 1,
    packs: [
      {
        id: "character-neon-chime",
        name: "霓音",
        items: [
          {
            id: "beach",
            kind: "image",
            name: "海边夜晚",
            category: "旅行",
            tags: ["海边", "夜晚"],
            url: "/media-packs/character-neon-chime/images/beach.webp",
          },
          {
            id: "tide-hug",
            kind: "sticker",
            name: "霓音抱抱",
            category: "情绪",
            tags: ["拥抱"],
            url: "/media-packs/character-neon-chime/stickers/hug.webp",
          },
        ],
      },
      {
        id: "character-snowbell",
        name: "雪铃",
        items: [
          {
            id: "snow-hello",
            kind: "sticker",
            name: "雪铃你好",
            category: "日常",
            tags: ["你好"],
            url: "/media-packs/character-snowbell/stickers/hello.webp",
          },
          {
            id: "snow-scenery",
            kind: "image",
            name: "雪铃雪景",
            category: "日常",
            tags: ["雪景"],
            url: "/media-packs/character-snowbell/images/scenery.webp",
          },
        ],
      },
    ],
  });
  mocks.save.mockResolvedValue(persona);
  mocks.pack.mockResolvedValue(persona);
  mocks.refresh.mockResolvedValue(undefined);
});
async function open(
  options: {
    persona?: Persona;
    kind?: PersonaMedia["kind"];
    conversation?: MediaConversation;
  } = {},
) {
  const view = mount(PersonaMediaLibrary, {
    attachTo: document.body,
    props: { persona, kind: "image", ...options },
    global: {
      stubs: {
        AppDialog: {
          template: '<div role="dialog"><slot /><slot name="footer" /></div>',
        },
      },
    },
  });
  await view.get(".persona-media-entry").trigger("click");
  await flushPromises();
  return view;
}

describe("素材库统一浏览与明确角色绑定", () => {
  it("通用素材打开不读取内置目录，展开角色时才读取且重复打开复用", async () => {
    const view = await open({
      persona: { ...persona, mediaPackIds: {} },
    });
    expect(mocks.load).not.toHaveBeenCalled();
    await view.get('[aria-label="选择素材角色"]').trigger("click");
    await flushPromises();
    expect(mocks.load).toHaveBeenCalledOnce();
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get(".persona-media-entry").trigger("click");
    await flushPromises();
    expect(mocks.load).toHaveBeenCalledOnce();
    view.unmount();
  });
  it("关闭取消中的目录后再次展开可重新读取，不会永久停在加载状态", async () => {
    let resolve!: (value: BuiltinMediaManifest) => void;
    mocks.load.mockReturnValueOnce(
      new Promise<BuiltinMediaManifest>((done) => {
        resolve = done;
      }),
    );
    const view = await open({ persona: { ...persona, mediaPackIds: {} } });
    await view.get('[aria-label="选择素材角色"]').trigger("click");
    expect(mocks.load).toHaveBeenCalledOnce();
    const signal = mocks.load.mock.calls[0]![0] as AbortSignal;
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(signal.aborted).toBe(true);
    await view.get(".persona-media-entry").trigger("click");
    await view.get('[aria-label="选择素材角色"]').trigger("click");
    await flushPromises();
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(
      view.get('[aria-label="刷新内置素材"]').attributes("disabled"),
    ).toBeUndefined();
    resolve({ version: 1, packs: [] });
    await flushPromises();
    expect(
      view.get('[data-character-id="character-neon-chime"]').text(),
    ).toContain("2 张");
    view.unmount();
  });
  it.each(["image", "sticker"] as const)(
    "%s 默认收起角色并保留男性空素材位置，展开筛选后可选用且不借用其他角色素材",
    async (kind) => {
      const view = await open({
        persona: automaticPersona,
        kind,
        conversation: { ...conversation, chatPetId: "character-luzhi" },
      });
      const toggle = view.get('[aria-label="选择素材角色"]');
      expect(toggle.attributes("aria-expanded")).toBe("false");
      expect(view.get(".persona-pack-picker").isVisible()).toBe(false);
      expect(toggle.text()).toContain("跟随会话宠物 · 陆执");
      expect(toggle.text()).toContain("0 张");
      expect(view.findAll(".persona-media-tile")).toHaveLength(0);
      expect(view.get('[aria-label="搜索素材"]').attributes("type")).toBe(
        "search",
      );

      await toggle.trigger("click");
      expect(toggle.attributes("aria-expanded")).toBe("true");
      expect(view.get(".persona-pack-picker").isVisible()).toBe(true);
      const group = (name: string) =>
        view
          .get(".persona-pack-groups")
          .findAll("button")
          .find((button) => button.text() === name)!;
      await group("男性角色").trigger("click");
      expect(
        view.findAll(".persona-pack-cards .persona-pack-card"),
      ).toHaveLength(11);
      expect(
        view.find('[data-character-id="character-neon-chime"]').exists(),
      ).toBe(false);
      const male = view.get('[data-character-id="character-jiangshu"]');
      expect(male.text()).toContain("0 张");
      await male.trigger("click");
      expect(toggle.attributes("aria-expanded")).toBe("false");
      expect(toggle.text()).toContain("江述");
      expect(view.findAll(".persona-media-tile")).toHaveLength(0);
      await view.get(".btn.primary").trigger("click");
      await flushPromises();
      expect(mocks.pack).toHaveBeenCalledWith(
        persona.id,
        "character-jiangshu",
        expect.any(Function),
        kind,
      );
      expect(mocks.save).not.toHaveBeenCalled();
      view.unmount();
    },
  );

  it("无需宠物即可创建自定义角色，为旧素材分配归属并保存独立的图片角色", async () => {
    const view = await open();
    await view.get('[aria-label="自定义角色名称"]').setValue("绯英");
    await view
      .findAll("button")
      .find((button) => button.text().includes("添加并选用"))!
      .trigger("click");
    expect(view.get(".persona-media-section-title").text()).toContain("绯英");
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view
      .get('[data-character-id="character-neon-chime"]')
      .trigger("click");
    await view
      .get('[aria-label="图片库第1项所属角色"]')
      .setValue("custom:绯英");
    expect(view.findAll(".persona-media-tile")).toHaveLength(1);
    await view.get('[data-character-id="custom:绯英"]').trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(1);
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.save.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ id: "local", characterId: "custom:绯英" }),
    ]);
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      "custom:绯英",
      expect.any(Function),
      "image",
    );
    expect(persona.mediaLibrary![0]!.characterId).toBe("character-neon-chime");
    view.unmount();
  });
  it("批量归类只修改当前筛选的本机素材，取消保留原始分类", async () => {
    const configured = {
      ...persona,
      mediaLibrary: [
        ...persona.mediaLibrary!,
        {
          ...persona.mediaLibrary![0]!,
          id: "dog",
          name: "本机小狗",
          characterId: "custom:小白",
        },
      ],
    };
    const view = await open({ persona: configured });
    await view.get('[aria-label="搜索素材"]').setValue("猫咪");
    await view.get('[aria-label="批量素材所属角色"]').setValue("custom:小白");
    await view.get(".persona-media-bulk button").trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view.get('[data-character-id="custom:小白"]').trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(2);
    await view.get(".btn:not(.small):not(.primary)").trigger("click");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(configured.mediaLibrary[0]!.characterId).toBe("character-neon-chime");
    expect(configured.mediaLibrary[1]!.characterId).toBe("custom:小白");
    view.unmount();
  });
  it("表情可选用已有自定义图片角色，分类不依赖开启宠物", async () => {
    const view = await open({
      persona: {
        ...persona,
        mediaPackIds: {},
        mediaLibrary: [
          { ...persona.mediaLibrary![0]!, characterId: "custom:绯英" },
          {
            ...persona.mediaLibrary![0]!,
            id: "sticker",
            kind: "sticker",
            name: "开心",
            characterId: undefined,
          },
        ],
      },
      kind: "sticker",
    });
    await view
      .get('[aria-label="表情包第1项所属角色"]')
      .setValue("custom:绯英");
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view.get(".persona-pack-custom").trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(1);
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.save).toHaveBeenCalledWith(
      persona.id,
      "sticker",
      [expect.objectContaining({ characterId: "custom:绯英" })],
      expect.any(Function),
    );
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      "custom:绯英",
      expect.any(Function),
      "sticker",
    );
    view.unmount();
  });
  it("本机和内置素材一起展示，可按来源、分类和标签查找，不提供胖吉猫选项", async () => {
    const view = await open();
    expect(view.get('[role="dialog"]').attributes("title")).toBe(
      "伙伴的图片库",
    );
    expect(view.findAll(".persona-media-tile")).toHaveLength(2);
    expect(view.findAll(".persona-pack-card")).toHaveLength(
      BUILTIN_MEDIA_CHARACTERS.length + 2,
    );
    expect(view.text()).not.toContain("Pusheen");
    await view.get('[aria-label="搜索素材"]').setValue("夜晚");
    expect(view.findAll(".persona-media-tile")).toHaveLength(1);
    expect(view.get(".persona-media-name").text()).toBe("海边夜晚");
    await view.get('[aria-label="搜索素材"]').setValue("");
    await view.findAll(".persona-media-sources button")[1]!.trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(1);
    expect(view.text()).not.toContain("同步至账号云端");
    expect(view.text()).toContain("本机 1/200");
    expect(view.find('[aria-label="按角色筛选素材"]').exists()).toBe(false);
    expect(view.find('[aria-label="导入素材所属角色"]').exists()).toBe(false);
    expect(
      view.get(".persona-media-create").attributes("open"),
    ).toBeUndefined();
    expect(view.get(".persona-media-bulk").attributes("open")).toBeUndefined();
    expect(
      view.get(".persona-media-item-details").attributes("open"),
    ).toBeUndefined();
    view.unmount();
  });
  it("手动刷新可立即显示后台新发布素材，并保留未保存本机编辑", async () => {
    const view = await open();
    await view
      .get('[aria-label="图片库第1项名称"]')
      .setValue("还未保存的本机猫咪");
    mocks.load.mockResolvedValueOnce({
      version: 1,
      packs: [
        {
          id: "character-neon-chime",
          name: "霓音",
          items: [
            {
              id: "admin-new",
              kind: "image",
              name: "后台新增图片",
              category: "日常",
              tags: ["开心"],
              url: "/media-packs/character-neon-chime/images/admin-new.webp?v=abcdef123456",
            },
          ],
        },
      ],
    });
    await view.get('[aria-label="刷新内置素材"]').trigger("click");
    await flushPromises();
    expect(mocks.load).toHaveBeenLastCalledWith(expect.any(AbortSignal), {
      force: true,
    });
    expect(view.text()).toContain("后台新增图片");
    expect(
      (view.get('[aria-label="图片库第1项名称"]').element as HTMLInputElement)
        .value,
    ).toBe("还未保存的本机猫咪");
    expect(mocks.save).not.toHaveBeenCalled();
    view.unmount();
  });
  it("只为当前素材类型保存角色偏好，不覆盖已有本机图片", async () => {
    const view = await open();
    const snow = view
      .findAll(".persona-pack-card")
      .find((item) => item.text().includes("雪铃"))!;
    await snow.trigger("click");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      "character-snowbell",
      expect.any(Function),
      "image",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    expect(persona.mediaLibrary).toHaveLength(1);
    expect(persona.mediaPackIds?.sticker).toBe("character-snowbell");
    view.unmount();
  });
  it("编辑本机标签保留汉字，取消不会修改原始素材", async () => {
    const view = await open();
    await view
      .get('[aria-label="图片库第1项标签"]')
      .setValue("猫咪，开心,午睡");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.save.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ id: "local", tags: ["猫咪", "开心", "午睡"] }),
    ]);
    expect(persona.mediaLibrary![0]!.tags).toBeUndefined();
    view.unmount();
  });
  it("新伙伴的图片和表情都默认跟随当前会话宠物", async () => {
    const view = await open({
      persona: automaticPersona,
      kind: "sticker",
      conversation,
    });
    expect(view.findAll(".persona-pack-card")).toHaveLength(
      BUILTIN_MEDIA_CHARACTERS.length + 2,
    );
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.get(".persona-media-section-title").text()).toContain(
      "跟随会话宠物 · 霓音",
    );
    expect(view.get(".persona-media-name").text()).toBe("霓音抱抱");
    expect(view.text()).not.toContain("雪铃你好");
    expect(view.get(".btn.primary").attributes("disabled")).toBeDefined();
    expect(mocks.pack).not.toHaveBeenCalled();
    view.unmount();
    const images = await open({
      persona: automaticPersona,
      kind: "image",
      conversation,
    });
    expect(images.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(images.get(".persona-media-name").text()).toBe("海边夜晚");
    expect(images.findAll(".persona-media-tile")).toHaveLength(2);
    images.unmount();
  });
  it("伙伴资料页解释自动跟随在具体会话内生效，不擅自选择其他角色", async () => {
    const view = await open({ persona: automaticPersona, kind: "sticker" });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.find(".persona-pack-follow-hint").exists()).toBe(false);
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view
      .findAll(".persona-pack-card")
      .find((entry) => entry.text().includes("雪铃"))!
      .trigger("click");
    expect(view.get(".persona-media-name").text()).toBe("雪铃你好");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      "character-snowbell",
      expect.any(Function),
      "sticker",
    );
    view.unmount();
  });
  it("隐藏会话宠物仍使用所选角色的自动表情", async () => {
    const hiddenConversation = { ...conversation, chatPetEnabled: false };
    const view = await open({
      persona: automaticPersona,
      kind: "sticker",
      conversation: hiddenConversation,
    });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.get(".persona-media-name").text()).toBe("霓音抱抱");
    expect(view.get(".persona-media-section-title").text()).toContain(
      "跟随会话宠物 · 霓音",
    );
    view.unmount();
  });
  it("保留已有手动角色，可改成跟随并存储选择标记而不是当前角色", async () => {
    const view = await open({ kind: "sticker", conversation });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(view.get(".persona-media-name").text()).toBe("雪铃你好");
    await view.get(".persona-pack-auto").trigger("click");
    expect(view.get(".persona-media-name").text()).toBe("霓音抱抱");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      expect.any(Function),
      "sticker",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    expect(persona.mediaPackIds?.image).toBe("character-neon-chime");
    view.unmount();
  });
  it("显式空角色映射保持不使用角色包，可以主动开启跟随", async () => {
    const view = await open({
      persona: { ...persona, mediaPackIds: {} },
      kind: "sticker",
      conversation,
    });
    expect(view.get(".persona-pack-none").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view.get(".persona-pack-auto").trigger("click");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      expect.any(Function),
      "sticker",
    );
    view.unmount();
  });
  it("自动跟随可以关闭，取消角色包时不删除已有本机表情", async () => {
    const localSticker = {
      ...persona.mediaLibrary![0]!,
      kind: "sticker" as const,
    };
    const view = await open({
      persona: { ...automaticPersona, mediaLibrary: [localSticker] },
      kind: "sticker",
      conversation,
    });
    await view.get(".persona-pack-none").trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    expect(view.get(".persona-media-section-title").text()).toContain(
      "通用素材",
    );
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      undefined,
      expect.any(Function),
      "sticker",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    view.unmount();
  });
  it("更换同一会话宠物更新自动预览，不重置未保存的本机编辑", async () => {
    const owner = {
      ...automaticPersona,
      mediaLibrary: [
        { ...persona.mediaLibrary![0]!, kind: "sticker" as const },
      ],
    };
    const view = await open({ persona: owner, kind: "sticker", conversation });
    await view.get('[aria-label="表情包第1项名称"]').setValue("尚未保存的表情");
    await view.setProps({
      conversation: { ...conversation, chatPetId: "character-snowbell" },
    });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.get(".persona-media-name").text()).toBe("雪铃你好");
    expect(view.find('[aria-label="表情包第1项名称"]').exists()).toBe(false);
    await view
      .get('[data-character-id="character-neon-chime"]')
      .trigger("click");
    expect(
      (view.get('[aria-label="表情包第1项名称"]').element as HTMLInputElement)
        .value,
    ).toBe("尚未保存的表情");
    await view.get(".persona-pack-auto").trigger("click");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).not.toHaveBeenCalled();
    expect(mocks.save.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ name: "尚未保存的表情" }),
    ]);
    view.unmount();
  });
  it("相同会话的无关刷新保留手动选择草稿与本机编辑", async () => {
    const owner = {
      ...automaticPersona,
      mediaLibrary: [
        { ...persona.mediaLibrary![0]!, kind: "sticker" as const },
      ],
    };
    const view = await open({ persona: owner, kind: "sticker", conversation });
    await view.get('[aria-label="表情包第1项名称"]').setValue("未保存草稿");
    await view
      .findAll(".persona-pack-card")
      .find((entry) => entry.text().includes("雪铃"))!
      .trigger("click");
    await view.setProps({
      persona: { ...owner, name: "伙伴新昵称", updatedAt: 2 },
      conversation: { ...conversation },
    });
    expect(view.find('[role="dialog"]').exists()).toBe(true);
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(view.get(".persona-media-name").text()).toBe("雪铃你好");
    expect(view.find('[aria-label="表情包第1项名称"]').exists()).toBe(false);
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      "character-snowbell",
      expect.any(Function),
      "sticker",
    );
    expect(mocks.save.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ name: "未保存草稿" }),
    ]);
    view.unmount();
  });
  it("切换至同一伙伴的另一会话时关闭编辑，迟到目录不恢复旧草稿", async () => {
    let resolve!: (value: BuiltinMediaManifest) => void;
    mocks.load.mockReturnValueOnce(
      new Promise<BuiltinMediaManifest>((done) => {
        resolve = done;
      }),
    );
    const view = await open({
      persona: automaticPersona,
      kind: "sticker",
      conversation,
    });
    expect(view.find('[role="dialog"]').exists()).toBe(true);
    await view.setProps({
      conversation: { ...conversation, id: "another-chat" },
    });
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    resolve({ version: 1, packs: [] });
    await flushPromises();
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    expect(mocks.pack).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
    view.unmount();
  });
  it("不支持角色素材的宠物不会回退到其他角色，可手动选择角色", async () => {
    const view = await open({
      persona: automaticPersona,
      kind: "sticker",
      conversation: { ...conversation, chatPetId: undefined },
    });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.find(".persona-pack-follow-hint").exists()).toBe(false);
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    await view
      .findAll(".persona-pack-card")
      .find((entry) => entry.text().includes("霓音"))!
      .trigger("click");
    expect(view.get(".persona-media-name").text()).toBe("霓音抱抱");
    view.unmount();
  });
  it("图片库无会话时解释进入私聊后跟随，不显示其他角色图片", async () => {
    const view = await open({ persona: automaticPersona, kind: "image" });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.find(".persona-pack-follow-hint").exists()).toBe(false);
    expect(view.findAll(".persona-media-name")).toHaveLength(0);
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    view.unmount();
  });
  it("图片库保留手动角色，恢复自动时存储自动标记且不影响表情选择", async () => {
    const view = await open({
      kind: "image",
      conversation: { ...conversation, chatPetId: "character-snowbell" },
    });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(view.get(".persona-media-name").text()).toBe("海边夜晚");
    await view.get(".persona-pack-auto").trigger("click");
    expect(view.get(".persona-media-name").text()).toBe("雪铃雪景");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      expect.any(Function),
      "image",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    expect(persona.mediaPackIds?.sticker).toBe("character-snowbell");
    view.unmount();
  });
  it("图片库显式关闭保持原意，可重新开启跟随", async () => {
    const view = await open({
      persona: { ...persona, mediaPackIds: {} },
      kind: "image",
      conversation,
    });
    expect(view.get(".persona-pack-none").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(view.findAll(".persona-media-name")).toHaveLength(0);
    await view.get(".persona-pack-auto").trigger("click");
    expect(view.get(".persona-media-name").text()).toBe("海边夜晚");
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      CONVERSATION_PET_MEDIA_PACK_ID,
      expect.any(Function),
      "image",
    );
    view.unmount();
  });
  it("图片库自动模式可关闭且保留本机图片", async () => {
    const view = await open({
      persona: automaticPersona,
      kind: "image",
      conversation,
    });
    await view.get(".persona-pack-none").trigger("click");
    expect(view.findAll(".persona-media-tile")).toHaveLength(0);
    expect(view.findAll(".persona-media-name")).toHaveLength(0);
    await view.get(".btn.primary").trigger("click");
    await flushPromises();
    expect(mocks.pack).toHaveBeenCalledWith(
      persona.id,
      undefined,
      expect.any(Function),
      "image",
    );
    expect(mocks.save).not.toHaveBeenCalled();
    view.unmount();
  });
  it("图片库跟随更换的宠物并保留本机编辑，无关刷新也不会重置手动草稿", async () => {
    const view = await open({
      persona: automaticPersona,
      kind: "image",
      conversation,
    });
    await view.get('[aria-label="图片库第1项名称"]').setValue("未保存本机图片");
    await view.setProps({
      conversation: { ...conversation, chatPetId: "character-snowbell" },
    });
    expect(view.get(".persona-media-name").text()).toBe("雪铃雪景");
    expect(view.find('[aria-label="图片库第1项名称"]').exists()).toBe(false);
    await view
      .findAll(".persona-pack-card")
      .find((entry) => entry.text().includes("霓音"))!
      .trigger("click");
    await view.setProps({
      persona: { ...automaticPersona, updatedAt: 2 },
      conversation: { ...conversation, chatPetId: "character-snowbell" },
    });
    expect(view.get(".persona-pack-auto").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(view.get(".persona-media-name").text()).toBe("海边夜晚");
    expect(
      (view.get('[aria-label="图片库第1项名称"]').element as HTMLInputElement)
        .value,
    ).toBe("未保存本机图片");
    view.unmount();
  });
});
