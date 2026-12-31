import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ChatBackgroundCropper from "../src/components/ChatBackgroundCropper.vue";
import { loadChatBackground } from "../src/core/media/chat-background";

vi.mock("../src/core/media/chat-background", () => ({
  loadChatBackground: vi.fn(),
  drawChatBackground: vi.fn(),
  exportChatBackground: vi.fn(),
}));
vi.mock("../src/core/media/background", async (original) => ({
  ...(await original<typeof import("../src/core/media/background")>()),
  isDynamicBackground: vi.fn().mockResolvedValue(false),
}));

let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.resetAllMocks();
});

describe("聊天背景弹窗恢复默认", () => {
  it("当前没有自定义背景或保存中时不重复提交清除", async () => {
    wrapper = mount(ChatBackgroundCropper, {
      global: { stubs: { teleport: true } },
    });
    const reset = wrapper.get("button.reset-background");
    expect(reset.attributes("disabled")).toBeDefined();
    await reset.trigger("click");
    expect(wrapper.emitted("save")).toBeUndefined();
    await wrapper.setProps({ hasBackground: true, saving: true });
    const savingReset = wrapper.get("button.reset-background");
    expect(savingReset.attributes("disabled")).toBeDefined();
    await savingReset.trigger("click");
    expect(wrapper.emitted("save")).toBeUndefined();
    await wrapper.setProps({ saving: false });
    expect(
      wrapper.get("button.reset-background").attributes("disabled"),
    ).toBeUndefined();
    await wrapper.get("button.reset-background").trigger("click");
    expect(wrapper.emitted("save")).toEqual([[""]]);
  });

  it("恢复默认会忽略尚未返回的选图解码结果", async () => {
    let resolve!: (image: HTMLImageElement) => void;
    vi.mocked(loadChatBackground).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    wrapper = mount(ChatBackgroundCropper, {
      props: { hasBackground: true },
      global: { stubs: { teleport: true } },
    });
    const input = wrapper.get<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input.element, "files", {
      value: [new File(["image"], "test.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await wrapper.get("button.reset-background").trigger("click");
    expect(wrapper.emitted("save")).toEqual([[""]]);
    resolve(document.createElement("img"));
    await flushPromises();
    expect(wrapper.find("canvas").exists()).toBe(false);
    expect(wrapper.get("button.primary").attributes("disabled")).toBeDefined();
  });
});
