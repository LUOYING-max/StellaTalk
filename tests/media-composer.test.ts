import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, onMounted, onUnmounted, ref } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import MediaComposer from "../src/components/MediaComposer.vue";
import SystemStickersView from "../src/views/chat/stickers/SystemStickersView.vue";
import MyStickersView from "../src/views/chat/stickers/MyStickersView.vue";
import { repository } from "../src/data/repositories";
import {
  prepareImageAttachment,
  isMediaRetained,
} from "../src/core/media/attachments";
import {
  pruneSharedDrafts,
  queueSharedDraft,
} from "../src/core/media/shared-draft";
import type { MessageAttachment } from "../src/data/models";

vi.mock("../src/core/media/attachments", async (original) => ({
  ...(await original<typeof import("../src/core/media/attachments")>()),
  prepareImageAttachment: vi.fn(),
}));
const image: MessageAttachment = {
  id: "image",
  kind: "image",
  name: "photo.png",
  mimeType: "image/png",
  size: 20,
  width: 40,
  height: 40,
};
const sticker = {
  id: "favorite",
  mediaId: "image",
  name: "开心",
  createdAt: 1,
};
let view: VueWrapper | undefined;
const mediaStub = {
  props: ["attachments"],
  template: '<span class="media-stub">{{ attachments[0].name }}</span>',
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prepareImageAttachment).mockResolvedValue({ ...image });
  vi.spyOn(repository, "cleanupMedia").mockResolvedValue(undefined);
  vi.spyOn(repository, "stickers").mockResolvedValue([sticker]);
  vi.spyOn(repository, "getMedia").mockResolvedValue({
    ...image,
    blob: new Blob(["image"], { type: "image/png" }),
    createdAt: 1,
  });
  vi.spyOn(repository, "addSticker").mockResolvedValue(sticker);
  vi.spyOn(repository, "touchSticker").mockResolvedValue(undefined);
  vi.spyOn(repository, "removeSticker").mockResolvedValue(undefined);
});
afterEach(() => {
  view?.unmount();
  view = undefined;
  pruneSharedDrafts([]);
  document.body.innerHTML = "";
});
function mounted(attachments: MessageAttachment[] = []) {
  const wrapper = mount(MediaComposer, {
    props: {
      modelValue: attachments,
      conversationId: "composer-chat",
      disabled: false,
      "onUpdate:modelValue": (value: MessageAttachment[]) => {
        void view?.setProps({ modelValue: value });
      },
    },
    attachTo: document.body,
    global: {
      stubs: {
        MessageMedia: mediaStub,
      },
    },
  });
  view = wrapper;
  return wrapper;
}
async function routed(path = "/chats/composer-chat") {
  const parentMounted = vi.fn();
  const parentUnmounted = vi.fn();
  const Parent = defineComponent({
    components: { MediaComposer },
    setup() {
      const attachments = ref<MessageAttachment[]>([]);
      const draft = ref("保留的聊天草稿");
      onMounted(parentMounted);
      onUnmounted(parentUnmounted);
      return { attachments, draft };
    },
    template:
      '<div><textarea v-model="draft" aria-label="消息草稿" /><MediaComposer v-model="attachments" conversation-id="composer-chat" :disabled="false" /></div>',
  });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/chats/:id",
        component: Parent,
        children: [
          {
            path: "stickers/system",
            component: SystemStickersView,
            meta: { stickerPanel: "system" },
          },
          {
            path: "stickers/mine",
            component: MyStickersView,
            meta: { stickerPanel: "mine" },
          },
        ],
      },
    ],
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(
    { template: "<RouterView />" },
    {
      attachTo: document.body,
      global: { plugins: [router], stubs: { MessageMedia: mediaStub } },
    },
  );
  view = wrapper;
  await flushPromises();
  return { wrapper, router, parentMounted, parentUnmounted };
}
async function switchSection(
  wrapper: VueWrapper,
  section: "系统表情" | "我的表情",
) {
  const button = wrapper
    .findAll('[aria-label="表情库切换"] button')
    .find((item) => item.text().includes(section));
  expect(button).toBeDefined();
  await button!.trigger("click");
  await flushPromises();
}
async function files(label: string, values: File[]) {
  const input = view!.get(`input[aria-label="${label}"]`);
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: values,
  });
  await input.trigger("change");
  await flushPromises();
}
describe("media composer", () => {
  it("photo and sticker pickers allow device image formats and filename-based selection", () => {
    const wrapper = mounted();
    for (const label of ["选择聊天图片", "导入表情文件"]) {
      const accepted = wrapper
        .get(`[aria-label="${label}"]`)
        .attributes("accept");
      expect(accepted).toContain("image/*");
      expect(accepted).toContain(".jpg");
      expect(accepted).toContain(".bmp");
      expect(accepted).toContain(".avif");
    }
  });

  it("opens the camera, leaves cancellation empty and previews a captured photo before sending", async () => {
    const wrapper = mounted();
    const input = wrapper.get<HTMLInputElement>('[aria-label="拍摄聊天照片"]');
    const open = vi.spyOn(input.element, "click").mockImplementation(() => {});
    await wrapper.get('[aria-label="打开表情包"]').trigger("click");
    await wrapper.get('[aria-label="拍照"]').trigger("click");
    expect(open).toHaveBeenCalledOnce();
    expect(input.attributes("accept")).toBe("image/*");
    expect(input.attributes("capture")).toBe("environment");
    expect(wrapper.find('[aria-label="表情面板"]').exists()).toBe(false);
    await files("拍摄聊天照片", []);
    expect(prepareImageAttachment).not.toHaveBeenCalled();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    const photo = new File(["photo"], "camera.jpg", { type: "image/jpeg" });
    await files("拍摄聊天照片", [photo]);
    expect(prepareImageAttachment).toHaveBeenCalledWith(photo, "image", {
      current: expect.any(Function),
    });
    expect(wrapper.props("modelValue")).toEqual([image]);
    expect(wrapper.find('[aria-label="待发送附件"]').exists()).toBe(true);
    expect(wrapper.emitted("busy")).toEqual([[true], [false]]);
    await wrapper.get('[aria-label="移除附件 1"]').trigger("click");
    expect(wrapper.props("modelValue")).toEqual([]);
  });
  it("disables capture during generation, image processing and at the attachment limit", async () => {
    const wrapper = mounted();
    const input = wrapper.get<HTMLInputElement>('[aria-label="拍摄聊天照片"]');
    const button = wrapper.get<HTMLButtonElement>('[aria-label="拍照"]');
    const open = vi.spyOn(input.element, "click").mockImplementation(() => {});
    await wrapper.setProps({ disabled: true });
    await button.trigger("click");
    expect(button.element.disabled).toBe(true);
    expect(open).not.toHaveBeenCalled();
    await wrapper.setProps({
      disabled: false,
      modelValue: Array(4).fill(image),
    });
    expect(button.element.disabled).toBe(true);
    expect(input.element.disabled).toBe(true);
    await button.trigger("click");
    expect(open).not.toHaveBeenCalled();
    expect(prepareImageAttachment).not.toHaveBeenCalled();
    await wrapper.setProps({ modelValue: [] });
    let finish!: (attachment: MessageAttachment) => void;
    vi.mocked(prepareImageAttachment).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await files("拍摄聊天照片", [new File(["photo"], "camera.jpg")]);
    expect(button.element.disabled).toBe(true);
    await button.trigger("click");
    expect(open).not.toHaveBeenCalled();
    finish(image);
    await flushPromises();
    expect(button.element.disabled).toBe(false);
  });
  it("adds a picture to a retained local draft, supports removal and cleans abandoned media", async () => {
    const wrapper = mounted();
    await files("选择聊天图片", [
      new File(["data"], "photo.png", { type: "image/png" }),
    ]);
    expect(prepareImageAttachment).toHaveBeenCalledWith(
      expect.any(File),
      "image",
      { current: expect.any(Function) },
    );
    expect(wrapper.get('[aria-label="待发送附件"]').text()).toContain(
      "photo.png",
    );
    expect(isMediaRetained("image")).toBe(true);
    await wrapper.get('[aria-label="移除附件 1"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[aria-label="待发送附件"]').exists()).toBe(false);
    expect(isMediaRetained("image")).toBe(false);
    expect(repository.cleanupMedia).toHaveBeenCalledWith(
      ["image"],
      expect.anything(),
    );
  });
  it("rejects more than four attachments before reading any file", async () => {
    const wrapper = mounted([image, image, image]);
    await files("选择聊天图片", [
      new File(["1"], "a.png"),
      new File(["2"], "b.png"),
    ]);
    expect(prepareImageAttachment).not.toHaveBeenCalled();
    expect(wrapper.emitted("error")?.[0]?.[0]).toContain("最多添加 4 张");
  });
  it("imports real files to the local sticker library and adds a chosen sticker to the draft", async () => {
    const wrapper = mounted();
    await wrapper.get('[aria-label="打开表情包"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('section[aria-label="系统表情"]').exists()).toBe(true);
    expect(repository.stickers).not.toHaveBeenCalled();
    await switchSection(wrapper, "我的表情");
    expect(wrapper.find('section[aria-label="我的表情"]').exists()).toBe(true);
    await files("导入表情文件", [
      new File(["gif"], "开心.gif", { type: "image/gif" }),
    ]);
    expect(repository.addSticker).toHaveBeenCalledWith(
      image,
      "开心",
      expect.objectContaining({ current: expect.any(Function) }),
    );
    const choose = document.querySelector<HTMLButtonElement>(
      '[aria-label="添加表情 开心"]',
    )!;
    choose.click();
    await flushPromises();
    expect(wrapper.props("modelValue")).toEqual([
      { ...image, kind: "sticker", name: "开心" },
    ]);
    expect(repository.touchSticker).toHaveBeenCalledWith(
      "favorite",
      expect.objectContaining({ current: expect.any(Function) }),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(wrapper.find('section[aria-label="表情面板"]').exists()).toBe(true);
  });
  it("keeps the system panel open when inserting emoji and only loads personal stickers on its tab", async () => {
    const wrapper = mounted();
    await wrapper.get('[aria-label="打开表情包"]').trigger("click");
    await flushPromises();
    const emoji = wrapper.get("[data-sticker-id]");
    const value = emoji.text();
    await emoji.trigger("click");
    expect(wrapper.emitted("emoji")).toEqual([[value]]);
    expect(wrapper.find('section[aria-label="表情面板"]').exists()).toBe(true);
    expect(repository.stickers).not.toHaveBeenCalled();
    await switchSection(wrapper, "我的表情");
    expect(repository.stickers).toHaveBeenCalledOnce();
    await switchSection(wrapper, "系统表情");
    expect(wrapper.find('section[aria-label="系统表情"]').exists()).toBe(true);
    expect(repository.stickers).toHaveBeenCalledOnce();
  });
  it("routes both sticker sections and closes without remounting the parent or losing draft attachments", async () => {
    const { wrapper, router, parentMounted, parentUnmounted } = await routed();
    const composer = wrapper.findComponent(MediaComposer);
    await files("选择聊天图片", [new File(["data"], "photo.png")]);
    await wrapper.get('[aria-label="消息草稿"]').setValue("切换前的草稿");
    await wrapper.get('[aria-label="打开表情包"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe(
      "/chats/composer-chat/stickers/system",
    );
    expect(wrapper.find('section[aria-label="系统表情"]').exists()).toBe(true);
    await switchSection(wrapper, "我的表情");
    expect(router.currentRoute.value.path).toBe(
      "/chats/composer-chat/stickers/mine",
    );
    expect(wrapper.find('section[aria-label="我的表情"]').exists()).toBe(true);
    await wrapper.get('[aria-label="收起表情面板"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/composer-chat");
    expect(wrapper.find('section[aria-label="表情面板"]').exists()).toBe(false);
    expect(wrapper.findComponent(MediaComposer).element).toBe(composer.element);
    expect(
      (wrapper.get('[aria-label="消息草稿"]').element as HTMLTextAreaElement)
        .value,
    ).toBe("切换前的草稿");
    expect(composer.props("modelValue")).toEqual([image]);
    expect(isMediaRetained(image.id)).toBe(true);
    expect(parentMounted).toHaveBeenCalledOnce();
    expect(parentUnmounted).not.toHaveBeenCalled();
  });
  it("opens a personal sticker deep link, keeps selection visible and handles Escape without losing the draft", async () => {
    const { wrapper, router, parentMounted, parentUnmounted } = await routed(
      "/chats/composer-chat/stickers/mine",
    );
    expect(wrapper.find('section[aria-label="我的表情"]').exists()).toBe(true);
    await wrapper.get('[aria-label="添加表情 开心"]').trigger("click");
    await flushPromises();
    const selected = [{ ...image, kind: "sticker", name: "开心" }];
    expect(wrapper.findComponent(MediaComposer).props("modelValue")).toEqual(
      selected,
    );
    expect(router.currentRoute.value.path).toBe(
      "/chats/composer-chat/stickers/mine",
    );
    expect(wrapper.find('section[aria-label="我的表情"]').exists()).toBe(true);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/composer-chat");
    expect(wrapper.findComponent(MediaComposer).props("modelValue")).toEqual(
      selected,
    );
    expect(
      (wrapper.get('[aria-label="消息草稿"]').element as HTMLTextAreaElement)
        .value,
    ).toBe("保留的聊天草稿");
    expect(parentMounted).toHaveBeenCalledOnce();
    expect(parentUnmounted).not.toHaveBeenCalled();
  });
  it("uses router back to leave the panel while the conversation composer stays mounted", async () => {
    const { wrapper, router, parentMounted, parentUnmounted } = await routed();
    await wrapper.get('[aria-label="打开表情包"]').trigger("click");
    await flushPromises();
    await switchSection(wrapper, "我的表情");
    router.back();
    await vi.waitFor(() =>
      expect(router.currentRoute.value.path).toBe("/chats/composer-chat"),
    );
    await flushPromises();
    expect(wrapper.find('section[aria-label="表情面板"]').exists()).toBe(false);
    expect(parentMounted).toHaveBeenCalledOnce();
    expect(parentUnmounted).not.toHaveBeenCalled();
    expect(
      (wrapper.get('[aria-label="消息草稿"]').element as HTMLTextAreaElement)
        .value,
    ).toBe("保留的聊天草稿");
  });
  it("reports processing errors without adding a blank attachment", async () => {
    const wrapper = mounted();
    vi.mocked(prepareImageAttachment).mockRejectedValue(
      new Error("损坏的图片"),
    );
    await files("选择聊天图片", [new File(["bad"], "bad.png")]);
    expect(wrapper.props("modelValue")).toEqual([]);
    expect(wrapper.emitted("error")?.[0]?.[0]).toContain("损坏的图片");
    expect(wrapper.emitted("busy")).toEqual([[true], [false]]);
  });
  it("does not attach an asynchronously decoded image after its conversation unmounts", async () => {
    const wrapper = mounted();
    let resolve!: (value: MessageAttachment) => void;
    vi.mocked(prepareImageAttachment).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const input = wrapper.get('input[aria-label="选择聊天图片"]');
    Object.defineProperty(input.element, "files", {
      value: [new File(["image"], "photo.png")],
    });
    await input.trigger("change");
    wrapper.unmount();
    view = undefined;
    resolve(image);
    await flushPromises();
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    expect(repository.cleanupMedia).toHaveBeenCalledWith(
      ["image"],
      expect.anything(),
    );
    expect(isMediaRetained("image")).toBe(false);
  });
  it("takes a shared draft without automatically sending it and preserves queued files while busy", async () => {
    const wrapper = mounted();
    await wrapper.setProps({ disabled: true });
    queueSharedDraft("composer-chat", [image]);
    await flushPromises();
    expect(wrapper.props("modelValue")).toEqual([]);
    expect(isMediaRetained("image")).toBe(true);
    await wrapper.setProps({ disabled: false });
    await flushPromises();
    expect(wrapper.props("modelValue")).toEqual([image]);
    expect(isMediaRetained("image")).toBe(true);
  });
  it.each([
    { kind: "image", success: true },
    { kind: "image", success: false },
    { kind: "sticker", success: true },
    { kind: "sticker", success: false },
  ] as const)(
    "accepts a queued shared draft after $kind processing finishes (success: $success)",
    async ({ kind, success }) => {
      const wrapper = mounted();
      let resolve!: (attachment: MessageAttachment) => void;
      let reject!: (cause: Error) => void;
      vi.mocked(prepareImageAttachment).mockImplementationOnce(
        () =>
          new Promise((done, failed) => {
            resolve = done;
            reject = failed;
          }),
      );
      await files(kind === "image" ? "选择聊天图片" : "导入表情文件", [
        new File(["data"], "photo.png"),
      ]);
      const shared = { ...image, id: "shared-image" };
      queueSharedDraft("composer-chat", [shared]);
      await flushPromises();
      expect(wrapper.props("modelValue")).toEqual([]);
      expect(isMediaRetained(shared.id)).toBe(true);
      if (success) resolve(image);
      else reject(new Error("损坏的图片"));
      await flushPromises();
      expect(wrapper.props("modelValue")).toEqual(
        success && kind === "image" ? [image, shared] : [shared],
      );
      expect(wrapper.emitted("busy")).toEqual([[true], [false]]);
      expect(isMediaRetained(shared.id)).toBe(true);
      wrapper.unmount();
      view = undefined;
      expect(isMediaRetained(shared.id)).toBe(false);
    },
  );
});
