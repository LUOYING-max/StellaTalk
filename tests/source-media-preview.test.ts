import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import SourceMediaPreview from "../src/components/SourceMediaPreview.vue";
import MediaPreview from "../src/components/MediaPreview.vue";
import { readBlobBytes } from "../src/core/media/attachments";

const platform = vi.hoisted(() => ({
  canShareMediaFile: vi.fn(),
  exportMediaFile: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
}));
vi.mock("../src/core/platform/files", () => platform);

const pngBytes = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 128, 13,
]);
const png = `data:image/png;base64,${btoa(String.fromCharCode(...pngBytes))}`;
let view: VueWrapper | undefined;
let appRoot: HTMLDivElement;
let thumbnail: HTMLButtonElement;
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  platform.canShareMediaFile.mockReturnValue(false);
  platform.exportMediaFile.mockResolvedValue("downloaded");
  fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  appRoot = document.createElement("div");
  appRoot.id = "app";
  thumbnail = document.createElement("button");
  thumbnail.textContent = "动态图片";
  appRoot.append(thumbnail);
  document.body.append(appRoot);
  thumbnail.focus();
});

afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function show(source = png) {
  view = mount(SourceMediaPreview, {
    attachTo: appRoot,
    props: { source, name: "动态原图" },
  });
  return view;
}
function button(name: string) {
  return document.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
}
function response() {
  return {
    ok: true,
    headers: new Headers({ "content-type": "image/png" }),
    body: null,
    blob: async () => new Blob([pngBytes], { type: "image/png" }),
  };
}

describe("动态复用聊天全屏图片查看", () => {
  it("data图片复用同一viewer并导出原字节，返回提示符合动态上下文", async () => {
    const wrapper = show();
    await vi.waitFor(() => expect(button("保存图片").disabled).toBe(false));
    expect(wrapper.findComponent(MediaPreview).exists()).toBe(true);
    expect(
      document.querySelector<HTMLImageElement>(".media-full-preview")?.src,
    ).toBe(png);
    expect(button("关闭图片预览").title).toBe("返回动态");
    expect(appRoot.inert).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    button("保存图片").click();
    await flushPromises();
    const exported = platform.exportMediaFile.mock.calls[0]![0];
    expect(exported.filename).toBe("动态原图.png");
    expect(exported.action).toBe("save");
    expect(exported.blob.type).toBe("image/png");
    expect(await readBlobBytes(exported.blob)).toEqual(pngBytes);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "已开始下载",
    );
  });

  it("远端原图准备失败保留关闭和Escape，卸载恢复来源焦点", async () => {
    fetcher.mockRejectedValueOnce(new Error("远端图片暂不可用"));
    const wrapper = show("https://images.example.test/photo.png");
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        "远端图片暂不可用",
      ),
    );
    expect(button("保存图片").disabled).toBe(true);
    expect(button("关闭图片预览").disabled).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "https://images.example.test/photo.png",
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: expect.any(AbortSignal),
      }),
    );
    button("关闭图片预览").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
    view = undefined;
    expect(document.activeElement).toBe(thumbnail);
    expect(appRoot.inert).toBe(false);
  });

  it("source变更取消旧下载，旧结果不能替换当前原图", async () => {
    let resolve!: (value: ReturnType<typeof response>) => void;
    fetcher.mockReturnValueOnce(
      new Promise<ReturnType<typeof response>>((accept) => {
        resolve = accept;
      }),
    );
    const wrapper = show("https://images.example.test/old.png");
    const signal = fetcher.mock.calls[0]![1].signal as AbortSignal;
    await wrapper.setProps({ source: png });
    expect(signal.aborted).toBe(true);
    await vi.waitFor(() => expect(button("保存图片").disabled).toBe(false));
    const current = wrapper.findComponent(MediaPreview).props("blob");
    resolve(response());
    await flushPromises();
    expect(wrapper.findComponent(MediaPreview).props("blob")).toBe(current);
    expect(
      document.querySelector<HTMLImageElement>(".media-full-preview")?.src,
    ).toBe(png);
  });

  it("下载中卸载立即取消，迟到网络结果不重建预览", async () => {
    let resolve!: (value: ReturnType<typeof response>) => void;
    fetcher.mockReturnValueOnce(
      new Promise<ReturnType<typeof response>>((accept) => {
        resolve = accept;
      }),
    );
    const wrapper = show("https://images.example.test/pending.png");
    const signal = fetcher.mock.calls[0]![1].signal as AbortSignal;
    wrapper.unmount();
    view = undefined;
    expect(signal.aborted).toBe(true);
    resolve(response());
    await flushPromises();
    expect(document.querySelector(".media-viewer")).toBeNull();
    expect(platform.exportMediaFile).not.toHaveBeenCalled();
  });

  it("伪装格式和非HTTPS来源不能成为可导出图片", async () => {
    const wrapper = show("data:image/png;base64,SGVsbG8=");
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')).not.toBeNull(),
    );
    expect(button("保存图片").disabled).toBe(true);
    await wrapper.setProps({ source: "http://example.test/photo.png" });
    await flushPromises();
    expect(fetcher).not.toHaveBeenCalled();
    expect(button("保存图片").disabled).toBe(true);
    expect(button("关闭图片预览").disabled).toBe(false);
  });
});
