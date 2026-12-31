import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeSharedImages,
  installSharedMedia,
  sharedImageToFile,
} from "../src/core/platform/shared-media";

const native = vi.hoisted(() => ({
  isNativePlatform: vi.fn(),
  getPlatform: vi.fn(),
  consume: vi.fn(),
  listen: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: native.isNativePlatform,
    getPlatform: native.getPlatform,
  },
  registerPlugin: () => ({
    consumeSharedImages: native.consume,
    addListener: native.listen,
  }),
}));
const picture = {
  base64: "R0lGODlh",
  mimeType: "image/gif" as const,
  name: "表情.gif",
};
let event: (() => void) | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  event = undefined;
  native.isNativePlatform.mockReturnValue(true);
  native.getPlatform.mockReturnValue("android");
  native.consume.mockResolvedValue({ images: [], errors: [] });
  native.remove.mockResolvedValue(undefined);
  native.listen.mockImplementation(async (_name, callback) => {
    event = callback;
    return { remove: native.remove };
  });
});
async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("Android shared image bridge", () => {
  it("does nothing on web or other native platforms", async () => {
    native.isNativePlatform.mockReturnValue(false);
    const onBatch = vi.fn();
    (await installSharedMedia(onBatch))();
    expect(await consumeSharedImages()).toEqual({ images: [], errors: [] });
    native.isNativePlatform.mockReturnValue(true);
    native.getPlatform.mockReturnValue("ios");
    (await installSharedMedia(onBatch))();
    expect(native.listen).not.toHaveBeenCalled();
    expect(native.consume).not.toHaveBeenCalled();
    expect(onBatch).not.toHaveBeenCalled();
  });

  it("installs the listener before consuming a cold-start share and delivers later shares once", async () => {
    native.consume.mockResolvedValueOnce({ images: [picture], errors: [] });
    const onBatch = vi.fn();
    const stop = await installSharedMedia(onBatch);
    expect(native.listen).toHaveBeenCalledWith(
      "sharedImagesReceived",
      expect.any(Function),
    );
    expect(native.listen.mock.invocationCallOrder[0]).toBeLessThan(
      native.consume.mock.invocationCallOrder[0]!,
    );
    expect(onBatch).toHaveBeenCalledExactlyOnceWith({
      images: [picture],
      errors: [],
    });
    event!();
    await settle();
    expect(onBatch).toHaveBeenCalledTimes(1);
    native.consume.mockResolvedValueOnce({
      images: [{ ...picture, name: "第二张.gif" }],
      errors: [],
    });
    event!();
    await settle();
    expect(onBatch).toHaveBeenCalledTimes(2);
    stop();
    expect(native.remove).toHaveBeenCalledExactlyOnceWith();
  });

  it("serializes overlapping notifications and ignores an in-flight result after disposal", async () => {
    const onBatch = vi.fn();
    const stop = await installSharedMedia(onBatch);
    let resolve!: (result: unknown) => void;
    native.consume.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    event!();
    event!();
    expect(native.consume).toHaveBeenCalledTimes(2);
    resolve({ images: [picture], errors: [] });
    await settle();
    expect(native.consume).toHaveBeenCalledTimes(3);
    expect(onBatch).toHaveBeenCalledExactlyOnceWith({
      images: [picture],
      errors: [],
    });
    native.consume.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    event!();
    stop();
    resolve({ images: [picture], errors: [] });
    await settle();
    event!();
    await settle();
    expect(onBatch).toHaveBeenCalledTimes(1);
    expect(native.consume).toHaveBeenCalledTimes(4);
  });

  it("validates native payloads, filters unsupported media, and strips file path characters", async () => {
    native.consume.mockResolvedValueOnce({
      images: [
        { ...picture, name: "../表情.gif" },
        { ...picture, mimeType: "image/svg+xml" },
        { ...picture, base64: "not base64" },
      ],
      errors: ["原应用未提供文件", 42],
    });
    const batch = await consumeSharedImages();
    expect(batch.images).toEqual([{ ...picture, name: ".._表情.gif" }]);
    expect(batch.errors).toHaveLength(3);
    expect(batch.errors[0]).toBe("原应用未提供文件");
    native.consume.mockResolvedValueOnce({
      images: Array.from({ length: 10 }, () => picture),
      errors: [],
    });
    const limited = await consumeSharedImages();
    expect(limited.images).toHaveLength(9);
    expect(limited.errors).toContain(
      "一次最多导入 9 张图片，超出的图片已跳过。",
    );
  });

  it("reports native failures and malformed results without phantom imported images", async () => {
    native.consume.mockRejectedValueOnce(new Error("Bridge failed"));
    const onBatch = vi.fn();
    const stop = await installSharedMedia(onBatch);
    expect(onBatch).toHaveBeenCalledExactlyOnceWith({
      images: [],
      errors: ["无法读取系统分享的图片，请重新分享。"],
    });
    native.consume.mockResolvedValueOnce({ images: "invalid", errors: [] });
    await expect(consumeSharedImages()).rejects.toThrow(
      "无法读取系统分享的图片",
    );
    stop();
  });

  it("turns raw base64 into a named local File without URLs or remote downloads", async () => {
    const file = sharedImageToFile(picture);
    expect(file.name).toBe("表情.gif");
    expect(file.type).toBe("image/gif");
    expect(file.size).toBe(6);
    const result = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(file);
    });
    expect(result).toBe("GIF89a");
    expect(() =>
      sharedImageToFile({
        ...picture,
        base64: "data:image/gif;base64,R0lGODlh",
      }),
    ).toThrow();
  });
});
