import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { router } from "../src/app/router";
import SystemStickersView from "../src/views/chat/stickers/SystemStickersView.vue";
import MyStickersView from "../src/views/chat/stickers/MyStickersView.vue";
import { systemStickerPack } from "../src/core/media/system-stickers";
import type {
  MessageAttachment,
  PersonaMedia,
  Sticker,
} from "../src/data/models";

const attachment: MessageAttachment = {
  id: "sticker-media",
  kind: "sticker",
  name: "开心",
  mimeType: "image/png",
  size: 20,
};
const sticker: Sticker = {
  id: "favorite-sticker",
  mediaId: attachment.id,
  name: attachment.name,
  createdAt: 1,
};

describe("sticker panel routes", () => {
  it("keeps both panels under the same conversation route", () => {
    const conversation = router.resolve("/chats/chat-a");
    const system = router.resolve("/chats/chat-a/stickers/system");
    const mine = router.resolve("/chats/chat-a/stickers/mine");
    expect(system.matched).toHaveLength(2);
    expect(mine.matched).toHaveLength(2);
    expect(system.matched[0]).toBe(conversation.matched[0]);
    expect(mine.matched[0]).toBe(conversation.matched[0]);
    expect(system.meta.stickerPanel).toBe("system");
    expect(mine.meta.stickerPanel).toBe("mine");
    expect(system.params.id).toBe("chat-a");
    expect(mine.params.id).toBe("chat-a");
  });
});

describe("system sticker panel", () => {
  it("inserts a built-in emoji and switches among stable categories", async () => {
    const view = mount(SystemStickersView);
    await view.get('[data-sticker-id="smile"]').trigger("click");
    expect(view.emitted("emoji")).toEqual([["😊"]]);
    const daily = view
      .findAll(".sticker-categories button")
      .find((button) => button.text().includes("生活"))!;
    await daily.trigger("click");
    expect(daily.attributes("aria-pressed")).toBe("true");
    expect(view.find('[data-sticker-id="coffee"]').exists()).toBe(true);
    expect(view.find('[data-sticker-id="smile"]').exists()).toBe(false);
    expect(systemStickerPack.id).toBe("system-default");
    expect(systemStickerPack.categories.map((category) => category.id)).toEqual(
      ["frequent", "moods", "gestures", "daily"],
    );
    view.unmount();
  });

  it("blocks inserting when the composer is disabled", async () => {
    const view = mount(SystemStickersView, { props: { disabled: true } });
    const emoji = view.get('[data-sticker-id="smile"]');
    expect(emoji.attributes("disabled")).toBeDefined();
    await emoji.trigger("click");
    expect(view.emitted("emoji")).toBeUndefined();
    view.unmount();
  });
});

function myStickers(library = [{ sticker, attachment }]) {
  return mount(MyStickersView, {
    props: { library, disabled: false, importing: false, notice: "" },
    global: {
      stubs: {
        MessageMedia: {
          props: ["attachments", "compact"],
          template: '<span class="media-stub">{{ attachments[0].name }}</span>',
        },
      },
    },
  });
}

describe("my sticker panel", () => {
  it("shows local stickers and emits selection, removal and import intents", async () => {
    const view = myStickers();
    expect(view.findAll(".sticker-tile")).toHaveLength(1);
    expect(view.get(".sticker-preview").attributes("inert")).toBeDefined();
    await view.get('[aria-label="添加表情 开心"]').trigger("click");
    expect(view.emitted("select")).toEqual([[attachment, sticker.id]]);
    await view.get('[aria-label="移除表情 开心"]').trigger("click");
    expect(view.emitted("remove")).toEqual([[sticker.id]]);
    await view.get(".sticker-import").trigger("click");
    expect(view.emitted("import")).toEqual([[]]);
    view.unmount();
  });

  it("shows import progress and blocks mutation while importing", async () => {
    const view = myStickers();
    await view.setProps({ importing: true, notice: "正在处理文件" });
    expect(view.get('[role="status"]').text()).toBe("正在处理文件");
    expect(view.get(".sticker-import").text()).toBe("正在导入");
    for (const button of view.findAll("button")) {
      expect(button.attributes("disabled")).toBeDefined();
      await button.trigger("click");
    }
    expect(view.emitted("select")).toBeUndefined();
    expect(view.emitted("remove")).toBeUndefined();
    expect(view.emitted("import")).toBeUndefined();
    view.unmount();
  });

  it("offers an album import in the empty state", async () => {
    const view = myStickers([]);
    expect(view.get(".sticker-empty").text()).toContain("把常用的表情放进来吧");
    expect(view.find(".sticker-grid").exists()).toBe(false);
    await view.get(".sticker-empty .sticker-import").trigger("click");
    expect(view.emitted("import")).toEqual([[]]);
    view.unmount();
  });

  it("deduplicates shared and local content while preserving distinct image and sticker intents", async () => {
    const view = myStickers();
    const shared: PersonaMedia = {
      id: `local-sticker:${sticker.id}`,
      kind: "sticker",
      name: "开心",
      url: "data:image/png;base64,local",
      createdAt: 1,
    };
    await view.setProps({
      library: [
        { sticker, attachment },
        { sticker: { ...sticker, id: "duplicate-local" }, attachment },
      ],
      canShare: true,
      sharedMedia: [
        shared,
        { ...shared, id: "photo", kind: "image", name: "照片" },
        { ...shared, id: "duplicate-photo", kind: "image", name: "重复照片" },
      ],
    });
    expect(view.findAll(".sticker-tile")).toHaveLength(2);
    expect(view.get(".sticker-header strong span").text()).toBe("2");
    expect(view.find('[aria-label="添加共享表情 开心"]').exists()).toBe(false);
    expect(view.find('[aria-label="共享表情给伙伴 开心"]').exists()).toBe(
      false,
    );
    expect(view.get(".sticker-shared-label").text()).toBe(
      "通用素材 · 伙伴共享",
    );
    await view.get('[aria-label="添加共享图片 照片"]').trigger("click");
    expect(view.emitted("sharedSelect")?.[0]?.[0]).toMatchObject({
      id: "photo",
      kind: "image",
    });
    view.unmount();
  });

  it("shows identical stickers assigned to different characters together", async () => {
    const view = myStickers();
    const shared: PersonaMedia = {
      id: `local-sticker:${sticker.id}`,
      kind: "sticker",
      name: "开心",
      url: "data:image/png;base64,local",
      createdAt: 1,
      characterId: "custom:绯英",
    };
    await view.setProps({
      sharedMedia: [
        shared,
        {
          ...shared,
          id: "other",
          name: "另一个角色的开心",
          characterId: "custom:小白",
        },
      ],
    });
    expect(view.findAll(".sticker-tile")).toHaveLength(2);
    expect(view.find('[role="combobox"]').exists()).toBe(false);
    const otherSticker = view.get(
      '[aria-label="添加共享表情 另一个角色的开心"]',
    );
    expect(otherSticker.text()).toContain("小白");
    await otherSticker.trigger("click");
    expect(view.emitted("sharedSelect")?.[0]?.[0]).toMatchObject({
      id: "other",
      characterId: "custom:小白",
    });
    expect(view.get(".sticker-shared-label").text()).toContain("绯英");
    await view.setProps({ sharedMedia: [] });
    expect(view.findAll(".sticker-tile")).toHaveLength(1);
    view.unmount();
  });

  it("offers explicit sharing for existing local stickers and blocks it while busy", async () => {
    const view = myStickers();
    await view.setProps({ canShare: true });
    const share = view.get('[aria-label="共享表情给伙伴 开心"]');
    await share.trigger("click");
    expect(view.emitted("share")).toEqual([[sticker.id]]);
    await view.setProps({ importing: true });
    await share.trigger("click");
    expect(view.emitted("share")).toHaveLength(1);
    view.unmount();
  });
});
