import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canShareMediaFile,
  exportMediaFile,
  exportTextFile,
} from "../src/core/platform/files";
import { readBlobBytes } from "../src/core/media/attachments";

const platform = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  writeFile: vi.fn(),
  deleteFile: vi.fn(),
  share: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: platform.isNativePlatform },
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    writeFile: platform.writeFile,
    deleteFile: platform.deleteFile,
  },
}));
vi.mock("@capacitor/share", () => ({
  Share: { share: platform.share },
}));

beforeEach(() => {
  vi.clearAllMocks();
  platform.isNativePlatform.mockReturnValue(false);
  platform.writeFile.mockResolvedValue({ uri: "file:///cache/export.json" });
  platform.deleteFile.mockResolvedValue(undefined);
  platform.share.mockResolvedValue({ activityType: "com.example.receiver" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("跨平台文件导出", () => {
  it("浏览器保留下载名称、MIME 和 Unicode 内容，延迟释放 Blob URL", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => "blob:export");
    const revokeObjectURL = vi.fn();
    const BaseURL = globalThis.URL;
    vi.stubGlobal(
      "URL",
      class extends BaseURL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const clicked: { filename?: string; href?: string } = {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.filename = this.download;
      clicked.href = this.href;
    });

    await expect(
      exportTextFile({
        content: "# 星语庭\n你好 🌸",
        filename: "我们的对话.md",
        mimeType: "text/markdown;charset=utf-8",
      }),
    ).resolves.toBe("downloaded");

    expect(clicked).toEqual({
      filename: "我们的对话.md",
      href: "blob:export",
    });
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob | undefined;
    expect(blob?.type).toBe("text/markdown;charset=utf-8");
    expect(blob?.size).toBe(
      new TextEncoder().encode("# 星语庭\n你好 🌸").length,
    );
    expect(platform.writeFile).not.toHaveBeenCalled();
    expect(platform.share).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:export");
  });

  it("Android 按 UTF-8 写入独立缓存路径后分享文件 URI", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    const content = JSON.stringify({ memory: "一起看樱花 🌸" });

    await expect(
      exportTextFile({
        content,
        filename: "星语庭-本地备份.json",
        mimeType: "application/json",
      }),
    ).resolves.toBe("shared");

    expect(platform.writeFile).toHaveBeenCalledWith({
      path: expect.stringMatching(
        /^stella-exports\/[^/]+\/星语庭-本地备份\.json$/,
      ),
      data: content,
      directory: "CACHE",
      encoding: "utf8",
      recursive: true,
    });
    expect(platform.share).toHaveBeenCalledWith({
      title: "星语庭-本地备份.json",
      dialogTitle: "分享或保存文件",
      files: ["file:///cache/export.json"],
    });
    expect(platform.writeFile.mock.invocationCallOrder[0]).toBeLessThan(
      platform.share.mock.invocationCallOrder[0]!,
    );
    expect(platform.deleteFile).not.toHaveBeenCalled();
  });

  it("原生文件名过滤路径分隔符并保留扩展名和 UTF-8 长度限制", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    await exportTextFile({
      content: "聊天记录",
      filename: "../" + "🌸".repeat(100) + ".md",
      mimeType: "text/markdown;charset=utf-8",
    });
    const path = platform.writeFile.mock.calls[0]![0].path as string;
    const filename = path.split("/").at(-1)!;
    expect(path.split("/")).toHaveLength(3);
    expect(filename).toMatch(/\.md$/);
    expect(filename.startsWith(".")).toBe(false);
    expect(new TextEncoder().encode(filename).length).toBeLessThan(255);
  });

  it.each([
    { name: "Error", message: "Share canceled" },
    { name: "Error", message: "Sharing cancelled" },
    { name: "AbortError", message: "The user aborted a request" },
  ])("取消系统分享返回 cancelled 并清除缓存：$message", async (cause) => {
    platform.isNativePlatform.mockReturnValue(true);
    platform.share.mockRejectedValueOnce(cause);
    await expect(
      exportTextFile({
        content: "{}",
        filename: "备份.json",
        mimeType: "application/json",
      }),
    ).resolves.toBe("cancelled");
    expect(platform.deleteFile).toHaveBeenCalledWith({
      path: platform.writeFile.mock.calls[0]![0].path,
      directory: "CACHE",
    });
  });

  it("未报告接收应用时不报告成功，并保留缓存以免打断接收方读取", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    platform.share.mockResolvedValueOnce({ activityType: "" });
    await expect(
      exportTextFile({
        content: "{}",
        filename: "备份.json",
        mimeType: "application/json",
      }),
    ).resolves.toBe("cancelled");
    expect(platform.deleteFile).not.toHaveBeenCalled();
  });

  it("取消分享后即使缓存清理失败也仍为取消", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    platform.share.mockRejectedValueOnce(new Error("Share canceled"));
    platform.deleteFile.mockRejectedValueOnce(new Error("cache busy"));
    await expect(
      exportTextFile({
        content: "{}",
        filename: "备份.json",
        mimeType: "application/json",
      }),
    ).resolves.toBe("cancelled");
  });

  it("缓存写入失败停止分享，并向调用方保留错误", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    const cause = new Error("存储空间不足");
    platform.writeFile.mockRejectedValueOnce(cause);
    await expect(
      exportTextFile({
        content: "{}",
        filename: "备份.json",
        mimeType: "application/json",
      }),
    ).rejects.toBe(cause);
    expect(platform.share).not.toHaveBeenCalled();
  });

  it("系统分享故障向调用方保留错误", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    const cause = new Error("分享服务不可用");
    platform.share.mockRejectedValueOnce(cause);
    await expect(
      exportTextFile({
        content: "{}",
        filename: "备份.json",
        mimeType: "application/json",
      }),
    ).rejects.toBe(cause);
  });
});

describe("图片原文件导出", () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 0, 255, 128, 13, 10]);
  const image = () => new Blob([bytes], { type: "image/png" });

  it("网页下载使用原始 Blob、清理文件名并延迟释放 URL", async () => {
    vi.useFakeTimers();
    const blob = image();
    const createObjectURL = vi.fn((_blob: Blob) => "blob:original-image");
    const revokeObjectURL = vi.fn();
    const BaseURL = globalThis.URL;
    vi.stubGlobal(
      "URL",
      class extends BaseURL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    click.mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("__旅行_照片.png");
      expect(this.href).toBe("blob:original-image");
    });

    await expect(
      exportMediaFile({ blob, filename: "../旅行/照片.png", action: "save" }),
    ).resolves.toBe("downloaded");
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:original-image");
    expect(platform.writeFile).not.toHaveBeenCalled();
  });

  it("原生图片按二进制 Base64 写缓存，再交给真实系统分享", async () => {
    platform.isNativePlatform.mockReturnValue(true);
    platform.writeFile.mockResolvedValueOnce({
      uri: "file:///cache/photo.png",
    });
    await expect(
      exportMediaFile({
        blob: image(),
        filename: "旅行照片.png",
        action: "save",
      }),
    ).resolves.toBe("shared");
    expect(platform.writeFile).toHaveBeenCalledWith({
      path: expect.stringMatching(/^stella-exports\/[^/]+\/旅行照片\.png$/),
      data: btoa(String.fromCharCode(...bytes)),
      directory: "CACHE",
      recursive: true,
    });
    expect(platform.writeFile.mock.calls[0]![0]).not.toHaveProperty("encoding");
    expect(platform.share).toHaveBeenCalledWith({
      title: "旅行照片.png",
      dialogTitle: "保存或分享图片",
      files: ["file:///cache/photo.png"],
    });
    expect(platform.deleteFile).not.toHaveBeenCalled();
  });

  it("网页只在文件分享受支持时提供能力，并把图片字节交给分享 API", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    vi.stubGlobal("navigator", { share, canShare });
    expect(canShareMediaFile(image(), "旅行照片.png")).toBe(true);
    await expect(
      exportMediaFile({
        blob: image(),
        filename: "旅行照片.png",
        action: "share",
      }),
    ).resolves.toBe("shared");
    const file = share.mock.calls[0]![0].files[0] as File;
    expect(file.name).toBe("旅行照片.png");
    expect(file.type).toBe("image/png");
    expect(await readBlobBytes(file)).toEqual(bytes);
    expect(platform.writeFile).not.toHaveBeenCalled();
  });

  it("网页取消分享不报告成功，真正故障保留错误", async () => {
    const share = vi.fn();
    vi.stubGlobal("navigator", { share, canShare: () => true });
    share.mockRejectedValueOnce(new DOMException("用户取消", "AbortError"));
    await expect(
      exportMediaFile({ blob: image(), filename: "照片.png", action: "share" }),
    ).resolves.toBe("cancelled");
    const cause = new Error("分享服务不可用");
    share.mockRejectedValueOnce(cause);
    await expect(
      exportMediaFile({ blob: image(), filename: "照片.png", action: "share" }),
    ).rejects.toBe(cause);
  });

  it.each([
    undefined,
    () => false,
    () => {
      throw new Error("unsupported");
    },
  ])("不支持或拒绝文件分享的网页不提供分享能力", async (canShare) => {
    const share = vi.fn();
    vi.stubGlobal("navigator", { share, canShare });
    expect(canShareMediaFile(image(), "照片.png")).toBe(false);
    await expect(
      exportMediaFile({ blob: image(), filename: "照片.png", action: "share" }),
    ).rejects.toThrow("不支持图片分享");
    expect(share).not.toHaveBeenCalled();
  });
});
