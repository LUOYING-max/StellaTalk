import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ApiConfigurationTutorial from "../src/components/ApiConfigurationTutorial.vue";
import TutorialsView from "../src/admin/views/TutorialsView.vue";
import { tutorialVideoUrl, type ApiTutorial } from "../src/core/app/tutorial";
import {
  readTutorial,
  saveTutorial,
  uploadTutorial,
  deleteTutorial,
} from "../src/admin/tutorials";

vi.mock("../src/admin/tutorials", () => ({
  readTutorial: vi.fn(),
  saveTutorial: vi.fn(),
  uploadTutorial: vi.fn(),
  deleteTutorial: vi.fn(),
}));
const stored: ApiTutorial = {
  providerId: "doubao",
  revision: 2,
  title: "配置 API 视频教程",
  description: "创建密钥并选择模型",
  enabled: true,
  videoUrl: "/tutorial-videos/550e8400-e29b-41d4-a716-446655440000.mp4",
  mimeType: "video/mp4",
  byteSize: 32,
  updatedAt: "2026-11-17T12:00:00Z",
};
let view: VueWrapper | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readTutorial).mockImplementation(async (providerId) => ({
    ...stored,
    providerId,
  }));
  vi.mocked(saveTutorial).mockImplementation(async (providerId, input) => ({
    ...stored,
    ...input,
    providerId,
    revision: input.revision + 1,
  }));
  vi.mocked(uploadTutorial).mockResolvedValue({ ...stored, revision: 3 });
  vi.mocked(deleteTutorial).mockResolvedValue({
    ...stored,
    revision: 4,
    enabled: false,
    videoUrl: null,
    mimeType: null,
    byteSize: 0,
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:local-tutorial-preview");
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "fullscreenElement");
  Reflect.deleteProperty(document, "exitFullscreen");
});
const dialogStub = {
  emits: ["close"],
  template:
    '<section role="dialog"><button data-close @click="$emit(\'close\')">关闭</button><slot /><slot name="footer" /></section>',
};
async function opened(tutorial: ApiTutorial | null = stored) {
  view = mount(ApiConfigurationTutorial, {
    props: { tutorial },
    global: {
      stubs: {
        AppDialog: dialogStub,
      },
    },
  });
  await flushPromises();
  return view;
}
describe("配置教程播放", () => {
  it("后台未发布时不显示入口", async () => {
    await opened(null);
    expect(view!.find("button").exists()).toBe(false);
    expect(view!.find("video").exists()).toBe(false);
  });
  it("点击后才加载视频，关闭后移除播放器", async () => {
    await opened();
    expect(view!.find("video").exists()).toBe(false);
    await view!.get("button").trigger("click");
    expect(view!.get("video").attributes("src")).toBe(
      tutorialVideoUrl(stored.videoUrl),
    );
    expect(view!.get("video").attributes("controls")).toBeDefined();
    await view!.get("[data-close]").trigger("click");
    expect(view!.find("video").exists()).toBe(false);
    view!.unmount();
    view = undefined;
  });
  it("播放失败有重试入口，不影响连接表单", async () => {
    await opened();
    await view!.get("button").trigger("click");
    await view!.get("video").trigger("error");
    expect(view!.get('[role="alert"]').text()).toContain("无法播放");
    await view!.get('[role="alert"] button').trigger("click");
    expect(view!.find("video").exists()).toBe(true);
  });
  it("弹窗不显示横屏按钮，方向选择仅出现在全屏播放器内", async () => {
    await opened();
    await view!.get("button").trigger("click");
    const video = view!.get("video").element as HTMLVideoElement;
    const frame = view!.get(".api-tutorial-frame");
    expect(view!.text()).not.toContain("横屏观看");
    expect(view!.find('[aria-label="切换到横屏"]').exists()).toBe(false);
    expect(view!.get("video").attributes("controlslist")).toBe("nofullscreen");
    const requestFullscreen = vi.fn().mockImplementation(async () => {
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        value: frame.element,
      });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.defineProperty(frame.element, "requestFullscreen", {
      configurable: true,
      value: requestFullscreen,
    });
    const lock = vi.fn().mockResolvedValue(undefined);
    const unlock = vi.fn();
    vi.stubGlobal("screen", { orientation: { lock, unlock } });
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreen,
    });
    await view!.get('[aria-label="全屏观看"]').trigger("click");
    await flushPromises();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(frame.classes()).toContain("is-fullscreen");
    expect(frame.classes()).not.toContain("is-landscape");
    expect(lock).not.toHaveBeenCalled();
    await frame.get('[aria-label="切换到横屏"]').trigger("click");
    await flushPromises();
    expect(lock).toHaveBeenCalledWith("landscape");
    expect(frame.classes()).toContain("is-landscape");
    await frame.get('[aria-label="切换到竖屏"]').trigger("click");
    await flushPromises();
    expect(lock).toHaveBeenLastCalledWith("portrait");
    expect(frame.classes()).not.toContain("is-landscape");
    expect(view!.get("video").element).toBe(video);
    await frame.get('[aria-label="退出全屏"]').trigger("click");
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(frame.classes()).not.toContain("is-fullscreen");
    expect(frame.find('[aria-label="切换到横屏"]').exists()).toBe(false);
  });
  it("原生全屏不可用时仍能在全屏内切换方向并保留进度", async () => {
    await opened();
    await view!.get("button").trigger("click");
    const video = view!.get("video").element as HTMLVideoElement;
    video.currentTime = 12;
    const frame = view!.get(".api-tutorial-frame");
    for (const name of ["requestFullscreen", "webkitRequestFullscreen"])
      Object.defineProperty(frame.element, name, {
        configurable: true,
        value: undefined,
      });
    await frame.get('[aria-label="全屏观看"]').trigger("click");
    await flushPromises();
    expect(frame.classes()).toContain("is-fullscreen");
    await frame.get('[aria-label="切换到横屏"]').trigger("click");
    expect(frame.classes()).toContain("is-landscape");
    expect(view!.get("video").element).toBe(video);
    expect(video.currentTime).toBe(12);
    await frame.get('[aria-label="退出全屏"]').trigger("click");
    expect(frame.classes()).not.toContain("is-landscape");
    expect(frame.classes()).not.toContain("is-fullscreen");
    expect(frame.find('[aria-label="全屏观看"]').exists()).toBe(true);
    expect(video.currentTime).toBe(12);
  });
  it("全屏请求被拒绝仍显示方向选择，返回键先退出全屏", async () => {
    await opened();
    await view!.get("button").trigger("click");
    const frame = view!.get(".api-tutorial-frame");
    Object.defineProperty(frame.element, "requestFullscreen", {
      configurable: true,
      value: vi.fn().mockRejectedValue(new Error("Fullscreen unavailable")),
    });
    await frame.get('[aria-label="全屏观看"]').trigger("click");
    await flushPromises();
    expect(frame.find('[aria-label="切换到横屏"]').exists()).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(frame.classes()).not.toContain("is-fullscreen");
    expect(view!.find("video").exists()).toBe(true);
  });
  it("系统退出全屏会清除横屏状态与方向锁", async () => {
    await opened();
    await view!.get("button").trigger("click");
    const frame = view!.get(".api-tutorial-frame");
    Object.defineProperty(frame.element, "requestFullscreen", {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    const unlock = vi.fn();
    vi.stubGlobal("screen", {
      orientation: { lock: vi.fn().mockResolvedValue(undefined), unlock },
    });
    await frame.get('[aria-label="全屏观看"]').trigger("click");
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      writable: true,
      value: frame.element,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    await frame.get('[aria-label="切换到横屏"]').trigger("click");
    Object.defineProperty(document, "fullscreenElement", { value: null });
    document.dispatchEvent(new Event("fullscreenchange"));
    await flushPromises();
    expect(frame.classes()).not.toContain("is-fullscreen");
    expect(frame.classes()).not.toContain("is-landscape");
    expect(unlock).toHaveBeenCalledTimes(1);
  });
  it("全屏播放失败会退出全屏，重试后可重新进入", async () => {
    await opened();
    await view!.get("button").trigger("click");
    await view!.get('[aria-label="全屏观看"]').trigger("click");
    await view!.get("video").trigger("error");
    expect(view!.find(".is-fullscreen").exists()).toBe(false);
    expect(view!.get('[role="alert"]').text()).toContain("无法播放");
    await view!.get('[role="alert"] button').trigger("click");
    expect(view!.find('[aria-label="全屏观看"]').exists()).toBe(true);
    expect(view!.find('[aria-label="切换到横屏"]').exists()).toBe(false);
  });
  it("视频地址只接受服务器生成的媒体路径", () => {
    for (const path of [
      "https://evil.example/video.mp4",
      "javascript:alert(1)",
      "/tutorial-videos/../secret",
      "/tutorial-videos/other.mp4",
    ])
      expect(tutorialVideoUrl(path)).toBe("");
  });
});
describe("后台教程管理", () => {
  it("上传新视频后使用新修订号保存展示设置，并保留未保存的标题", async () => {
    view = mount(TutorialsView);
    await flushPromises();
    await view.get("#tutorial-title").setValue("新的配置教程");
    const input = view.get('input[type="file"]');
    const file = new File([new Uint8Array(32)], "api-guide.mp4", {
      type: "video/mp4",
    });
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [file],
    });
    await input.trigger("change");
    const upload = view
      .findAll("button")
      .find((button) => button.text() === "上传视频")!;
    await upload.trigger("click");
    await flushPromises();
    expect(uploadTutorial).toHaveBeenCalledWith(
      "doubao",
      file,
      2,
      expect.any(AbortSignal),
    );
    expect(view.get<HTMLInputElement>("#tutorial-title").element.value).toBe(
      "新的配置教程",
    );
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveTutorial).toHaveBeenCalledWith(
      "doubao",
      expect.objectContaining({
        revision: 3,
        title: "新的配置教程",
        enabled: true,
      }),
      expect.any(AbortSignal),
    );
    view.unmount();
    view = undefined;
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      "blob:local-tutorial-preview",
    );
  });
  it("未上传视频时不能开启展示，上传失败保留原设置", async () => {
    vi.mocked(readTutorial).mockResolvedValueOnce({
      ...stored,
      videoUrl: null,
      enabled: false,
    });
    view = mount(TutorialsView);
    await flushPromises();
    expect(
      view.get('input[type="checkbox"]').attributes("disabled"),
    ).toBeDefined();
    vi.mocked(uploadTutorial).mockRejectedValueOnce(
      new Error("视频上传未完成"),
    );
    const input = view.get('input[type="file"]');
    Object.defineProperty(input.element, "files", {
      value: [
        new File([new Uint8Array(32)], "guide.mp4", { type: "video/mp4" }),
      ],
    });
    await input.trigger("change");
    await view
      .findAll("button")
      .find((button) => button.text() === "上传视频")!
      .trigger("click");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("上传未完成");
    expect(saveTutorial).not.toHaveBeenCalled();
    expect(
      view.get('input[type="checkbox"]').attributes("disabled"),
    ).toBeDefined();
  });
  it("切换分类独立读取，并清除未上传的视频和预览", async () => {
    view = mount(TutorialsView);
    await flushPromises();
    const input = view.get('input[type="file"]');
    Object.defineProperty(input.element, "files", {
      value: [
        new File([new Uint8Array(32)], "draft.mp4", { type: "video/mp4" }),
      ],
    });
    await input.trigger("change");
    await view.get("#tutorial-provider").setValue("deepseek");
    await flushPromises();
    expect(readTutorial).toHaveBeenLastCalledWith(
      "deepseek",
      expect.any(AbortSignal),
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      "blob:local-tutorial-preview",
    );
    expect(
      view
        .findAll("button")
        .find((button) => button.text() === "上传视频")!
        .attributes("disabled"),
    ).toBeDefined();
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(saveTutorial).toHaveBeenLastCalledWith(
      "deepseek",
      expect.any(Object),
      expect.any(AbortSignal),
    );
    expect(uploadTutorial).not.toHaveBeenCalled();
  });
  it("删除须确认，只删除当前分类并关闭入口", async () => {
    view = mount(TutorialsView, {
      global: { stubs: { AdminDialog: dialogStub } },
    });
    await flushPromises();
    await view
      .findAll("button")
      .find((button) => button.text().includes("删除视频"))!
      .trigger("click");
    expect(deleteTutorial).not.toHaveBeenCalled();
    await view
      .findAll("button")
      .find((button) => button.text() === "确认删除")!
      .trigger("click");
    await flushPromises();
    expect(deleteTutorial).toHaveBeenCalledWith(
      "doubao",
      2,
      expect.any(AbortSignal),
    );
    expect(view.find("[role=dialog]").exists()).toBe(false);
    expect(
      view.get('input[type="checkbox"]').attributes("disabled"),
    ).toBeDefined();
    expect(
      view
        .findAll("button")
        .some((button) => button.text().includes("删除视频")),
    ).toBe(false);
  });
  it("删除冲突保留原视频并展示错误", async () => {
    vi.mocked(deleteTutorial).mockRejectedValueOnce(
      new Error("教程已被其他管理员更新"),
    );
    view = mount(TutorialsView, {
      global: { stubs: { AdminDialog: dialogStub } },
    });
    await flushPromises();
    await view
      .findAll("button")
      .find((button) => button.text().includes("删除视频"))!
      .trigger("click");
    await view
      .findAll("button")
      .find((button) => button.text() === "确认删除")!
      .trigger("click");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("其他管理员更新");
    expect(view.find("[role=dialog]").exists()).toBe(true);
    expect(
      view
        .findAll("button")
        .some((button) => button.text().includes("删除视频")),
    ).toBe(true);
  });
});
