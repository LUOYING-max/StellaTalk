import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import MediaPreview from "../src/components/MediaPreview.vue";
import MessageMedia from "../src/components/MessageMedia.vue";
import { repository } from "../src/data/repositories";
import type { MessageAttachment } from "../src/data/models";

const platform = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  canShareMediaFile: vi.fn(),
  exportMediaFile: vi.fn(),
}));
vi.mock("@capacitor/core", async (original) => {
  const actual = await original<typeof import("@capacitor/core")>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: platform.isNativePlatform,
    },
  };
});
vi.mock("../src/core/platform/files", () => ({
  canShareMediaFile: platform.canShareMediaFile,
  exportMediaFile: platform.exportMediaFile,
}));

const attachment: MessageAttachment = {
  id: "photo",
  kind: "image",
  name: "旅行照片.png",
  mimeType: "image/png",
  size: 8,
  width: 240,
  height: 160,
};
let view: VueWrapper | undefined;
let appRoot: HTMLDivElement;
let thumbnail: HTMLButtonElement;
let blob: Blob;

beforeEach(() => {
  vi.clearAllMocks();
  platform.isNativePlatform.mockReturnValue(false);
  platform.canShareMediaFile.mockReturnValue(false);
  platform.exportMediaFile.mockResolvedValue("downloaded");
  appRoot = document.createElement("div");
  appRoot.id = "app";
  thumbnail = document.createElement("button");
  thumbnail.textContent = "聊天图片";
  appRoot.append(thumbnail);
  document.body.append(appRoot);
  thumbnail.focus();
  blob = new Blob([new Uint8Array([137, 80, 78, 71, 0, 255, 128, 13])], {
    type: "image/png",
  });
});

afterEach(() => {
  view?.unmount();
  view = undefined;
  document.body.innerHTML = "";
});

function mounted() {
  view = mount(MediaPreview, {
    attachTo: appRoot,
    props: { attachment, source: "blob:photo", blob },
  });
  return view;
}

function button(name: string) {
  return document.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
}

function previewStage() {
  const stage = document.querySelector<HTMLElement>(".media-viewer-stage")!;
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 300,
    bottom: 300,
    width: 300,
    height: 300,
    toJSON: () => ({}),
  });
  return stage;
}

function pointer(
  stage: HTMLElement,
  type: string,
  id: number,
  x: number,
  y: number,
  pointerType = "touch",
) {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperties(event, {
    pointerId: { value: id },
    pointerType: { value: pointerType },
  });
  stage.dispatchEvent(event);
}

function imageTransform() {
  return document.querySelector<HTMLImageElement>(".media-full-preview")!.style
    .transform;
}

describe("全屏图片预览", () => {
  it("拦截触摸移动和Safari捏合默认行为，不让浏览器缩放页面UI", async () => {
    mounted();
    const stage = previewStage();
    for (const type of [
      "touchmove",
      "gesturestart",
      "gesturechange",
      "gestureend",
    ]) {
      const reachedPage = vi.fn();
      document.addEventListener(type, reachedPage);
      try {
        const event = new Event(type, { bubbles: true, cancelable: true });
        stage.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(reachedPage).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener(type, reachedPage);
      }
    }
  });

  it("双击放大后可以拖动查看，拖动受图片实际边界限制并可还原", async () => {
    mounted();
    const stage = previewStage();
    stage.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 150, clientY: 150 }),
    );
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(2)");
    pointer(stage, "pointerdown", 1, 150, 150, "mouse");
    pointer(stage, "pointermove", 1, 1000, 1000, "mouse");
    pointer(stage, "pointerup", 1, 1000, 1000, "mouse");
    await flushPromises();
    // The 3:2 image only extends 50px above/below this square stage at 2x.
    expect(imageTransform()).toBe("translate(150px, 50px) scale(2)");
    stage.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 150, clientY: 150 }),
    );
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(1)");
  });

  it("双指缩放保留手势中心，取消手势后不再拖动图片", async () => {
    const wrapper = mounted();
    await wrapper.setProps({
      attachment: { ...attachment, width: 300, height: 300 },
    });
    const stage = previewStage();
    pointer(stage, "pointerdown", 1, 100, 150);
    pointer(stage, "pointerdown", 2, 200, 150);
    pointer(stage, "pointermove", 2, 250, 150);
    await flushPromises();
    expect(imageTransform()).toBe("translate(25px, 0px) scale(1.5)");
    pointer(stage, "pointermove", 1, 50, 150);
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(2)");
    pointer(stage, "pointercancel", 1, 50, 150);
    pointer(stage, "pointercancel", 2, 250, 150);
    pointer(stage, "pointermove", 2, 0, 0);
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(2)");
  });

  it("双击触屏放大只处理一次，拖动不会被误认为第二次点击", async () => {
    mounted();
    const stage = previewStage();
    pointer(stage, "pointerdown", 1, 150, 150);
    pointer(stage, "pointerup", 1, 150, 150);
    pointer(stage, "pointerdown", 2, 150, 150);
    pointer(stage, "pointerup", 2, 150, 150);
    stage.dispatchEvent(
      new MouseEvent("dblclick", { clientX: 150, clientY: 150 }),
    );
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(2)");
    pointer(stage, "pointerdown", 3, 150, 150);
    pointer(stage, "pointermove", 3, 180, 150);
    pointer(stage, "pointerup", 3, 180, 150);
    await flushPromises();
    expect(imageTransform()).toBe("translate(30px, 0px) scale(2)");
  });

  it("滚轮和按钮限制放大倍数，视口变化和换图恢复完整图片", async () => {
    const wrapper = mounted();
    const stage = previewStage();
    for (let i = 0; i < 5; i++) {
      stage.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: -1000,
          clientX: 150,
          clientY: 150,
          cancelable: true,
        }),
      );
    }
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(4)");
    expect(button("放大图片").disabled).toBe(true);
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(1)");
    expect(button("缩小图片").disabled).toBe(true);
    button("放大图片").click();
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(1.5)");
    await wrapper.setProps({ source: "blob:next-photo" });
    expect(imageTransform()).toBe("translate(0px, 0px) scale(1)");
    for (let i = 0; i < 5; i++) {
      stage.dispatchEvent(
        new WheelEvent("wheel", { deltaY: 1000, cancelable: true }),
      );
    }
    await flushPromises();
    expect(imageTransform()).toBe("translate(0px, 0px) scale(1)");
  });

  it("图片加载失败显示原因并保留关闭操作，换图清除错误", async () => {
    const wrapper = mounted();
    document
      .querySelector(".media-full-preview")!
      .dispatchEvent(new Event("error"));
    await flushPromises();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "图片加载失败",
    );
    expect(button("放大图片").disabled).toBe(true);
    expect(button("关闭图片预览").disabled).toBe(false);
    await wrapper.setProps({ source: "blob:next-photo" });
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(button("放大图片").disabled).toBe(false);
  });

  it("通过聊天图片打开，关闭后恢复缩略图焦点并保留聊天 DOM", async () => {
    vi.spyOn(repository, "getMedia").mockResolvedValue({
      ...attachment,
      blob,
      createdAt: 1,
    });
    view = mount(MessageMedia, {
      attachTo: appRoot,
      props: { attachments: [attachment] },
    });
    await vi.waitFor(() => expect(view!.find("img").exists()).toBe(true));
    const image = view.get("img");
    await image.trigger("click");
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')?.parentElement).toBe(
      document.body,
    );
    expect(appRoot.inert).toBe(true);
    expect(document.activeElement).toBe(button("关闭图片预览"));
    expect(document.querySelector(".dialog-header")).toBeNull();
    button("关闭图片预览").click();
    await flushPromises();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(appRoot.inert).toBe(false);
    expect(document.activeElement).toBe(image.element);
    expect(view.get(".message-media img").element).toBe(image.element);
  });

  it("圈定键盘焦点，Escape 关闭且不触发下面弹窗的 Escape", async () => {
    const wrapper = mounted();
    await flushPromises();
    const close = button("关闭图片预览");
    const save = button("保存图片");
    close.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(save);
    save.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(close);
    const underlyingEscape = vi.fn();
    document.addEventListener("keydown", underlyingEscape);
    try {
      close.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      expect(wrapper.emitted("close")).toHaveLength(1);
      expect(underlyingEscape).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", underlyingEscape);
    }
    wrapper.unmount();
    view = undefined;
    expect(document.activeElement).toBe(thumbnail);
    expect(appRoot.inert).toBe(false);
  });

  it("保存传递原始图片 Blob，忙碌时禁用导出并报告真实下载状态", async () => {
    let finish: (result: string) => void = () => undefined;
    platform.exportMediaFile.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    mounted();
    await flushPromises();
    button("保存图片").click();
    await flushPromises();
    expect(button("保存图片").disabled).toBe(true);
    button("保存图片").click();
    expect(platform.exportMediaFile).toHaveBeenCalledOnce();
    expect(platform.exportMediaFile).toHaveBeenCalledWith({
      blob,
      filename: "旅行照片.png",
      action: "save",
    });
    expect(platform.exportMediaFile.mock.calls[0]![0].blob).toBe(blob);
    finish("downloaded");
    await flushPromises();
    expect(button("保存图片").disabled).toBe(false);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "已开始下载图片",
    );
  });

  it("文件分享可用时才显示网页分享，取消不报告成功，失败后可重试", async () => {
    platform.canShareMediaFile.mockReturnValue(true);
    platform.exportMediaFile.mockResolvedValueOnce("cancelled");
    mounted();
    await flushPromises();
    button("分享图片").click();
    await flushPromises();
    expect(platform.exportMediaFile).toHaveBeenCalledWith({
      blob,
      filename: "旅行照片.png",
      action: "share",
    });
    expect(document.querySelector('[role="status"]')).toBeNull();
    platform.exportMediaFile.mockRejectedValueOnce(new Error("分享服务不可用"));
    button("分享图片").click();
    await flushPromises();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "分享服务不可用",
    );
    expect(button("分享图片").disabled).toBe(false);
    platform.exportMediaFile.mockResolvedValueOnce("shared");
    button("分享图片").click();
    await flushPromises();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "已交给所选应用",
    );
  });

  it("原生平台使用真实保存/分享入口，并保留原先 inert 状态", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    platform.canShareMediaFile.mockReturnValue(true);
    appRoot.inert = true;
    mounted();
    await flushPromises();
    expect(button("分享图片")).toBeNull();
    expect(button("保存图片")).toBeNull();
    button("保存或分享图片").click();
    await flushPromises();
    expect(platform.exportMediaFile).toHaveBeenCalledWith({
      blob,
      filename: "旅行照片.png",
      action: "save",
    });
    view!.unmount();
    view = undefined;
    expect(appRoot.inert).toBe(true);
  });
});
