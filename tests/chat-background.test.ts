import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drawChatBackground,
  exportChatBackground,
  isChatBackground,
  loadChatBackground,
} from "../src/core/media/chat-background";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=";
const JPEG = "data:image/jpeg;base64," + btoa("\xff\xd8\xfftest");
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("聊天背景裁剪", () => {
  it("按3:4画幅居中裁剪，固定输出900×1200", () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const canvas = document.createElement("canvas");
    const image = {
      naturalWidth: 1600,
      naturalHeight: 1200,
    } as HTMLImageElement;
    drawChatBackground(canvas, image, { zoom: 1, x: 0.5, y: 0.5 });
    expect(drawImage).toHaveBeenCalledWith(
      image,
      350,
      0,
      900,
      1200,
      0,
      0,
      900,
      1200,
    );
    expect([canvas.width, canvas.height]).toEqual([900, 1200]);
  });
  it("缩放和位置有限制，拖动不能露出画幅外空白", () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const image = {
      naturalWidth: 1600,
      naturalHeight: 1200,
    } as HTMLImageElement;
    drawChatBackground(document.createElement("canvas"), image, {
      zoom: 30,
      x: -10,
      y: 20,
    });
    expect(drawImage).toHaveBeenCalledWith(
      image,
      0,
      800,
      300,
      400,
      0,
      0,
      900,
      1200,
    );
  });
  it("输出必须是有真实位图签名的内嵌图片且小于2MB", () => {
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toDataURL").mockReturnValue(JPEG);
    expect(exportChatBackground(canvas)).toBe(JPEG);
    for (const invalid of [
      "https://example.com/a.png",
      "data:image/svg+xml;base64,PHN2Zy8+",
      PNG.replace("image/png", "image/jpeg"),
      "data:image/png;base64," + "A".repeat(2 * 1024 * 1024),
    ])
      expect(isChatBackground(invalid)).toBe(false);
    vi.spyOn(canvas, "toDataURL").mockReturnValue(
      "data:image/jpeg;base64," + "A".repeat(2 * 1024 * 1024),
    );
    expect(() => exportChatBackground(canvas)).toThrow("过大");
  });
  it("拒绝SVG、GIF、伪装格式及过大的输入文件", async () => {
    await expect(
      loadChatBackground(
        new File(["<svg/>"], "a.svg", { type: "image/svg+xml" }),
      ),
    ).rejects.toThrow("JPEG");
    await expect(
      loadChatBackground(new File(["GIF89a"], "a.gif", { type: "image/gif" })),
    ).rejects.toThrow("JPEG");
    await expect(
      loadChatBackground(
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], "a.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow("10 MB");
    await expect(
      loadChatBackground(new File(["<svg/>"], "a.png", { type: "image/png" })),
    ).rejects.toThrow("格式不符");
    await expect(
      loadChatBackground(new File(["GIF89a"], "a.png", { type: "image/png" })),
    ).rejects.toThrow("格式不符");
    await expect(
      loadChatBackground(
        new File(["not an image"], "a.png", { type: "image/png" }),
      ),
    ).rejects.toThrow("格式不符");
    await expect(
      loadChatBackground(
        new File(["0000ftypavif"], "a.png", { type: "image/png" }),
      ),
    ).rejects.toThrow("格式不符");
  });
  it("从本地解码并保留安全内嵌来源，不发网络请求", async () => {
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1600;
        naturalHeight = 1200;
        onload?: () => void;
        set src(_source: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(PNG);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const bytes = Uint8Array.from(atob(PNG.split(",")[1]!), (c) =>
      c.charCodeAt(0),
    );
    const image = await loadChatBackground(
      new File([bytes], "a.png", { type: "image/png" }),
    );
    expect(image.naturalWidth).toBe(1600);
    expect(fetch).not.toHaveBeenCalled();
  });
});
