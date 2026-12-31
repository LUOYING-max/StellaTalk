import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  isCoverImage,
  prepareCover,
  MAX_PERSONA_COVER_LENGTH,
  validatePersonaCover,
  validateCover,
} from "../src/core/media/cover";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import { parseBackup } from "../src/data/repositories/validation";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const WEBP = "data:image/webp;base64," + btoa("RIFF\0\0\0\0WEBPVP8 ");
const pngFile = () =>
  new File(
    [Uint8Array.from(atob(PNG.split(",")[1]!), (byte) => byte.charCodeAt(0))],
    "封面.png",
    { type: "image/png" },
  );

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await db.delete();
});

function imageSize(width: number, height: number) {
  const sources: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = width;
      naturalHeight = height;
      onload?: () => void;
      set src(value: string) {
        sources.push(value);
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  return sources;
}

function canvasOutput(result = WEBP) {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(result);
  return drawImage;
}

describe("本地个人封面", () => {
  it("伙伴封面复用位图验证并按较小云请求预算继续压缩", async () => {
    imageSize(2400, 1200);
    canvasOutput();
    const oversized =
      "data:image/webp;base64," + btoa("RIFF0000WEBP" + "a".repeat(400_000));
    expect(isCoverImage(oversized)).toBe(true);
    expect(validatePersonaCover(oversized)).toBe(false);
    expect(validatePersonaCover(PNG)).toBe(true);
    expect(validatePersonaCover("")).toBe(true);
    expect(validatePersonaCover("https://example.test/banner.png")).toBe(false);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValueOnce(oversized)
      .mockReturnValue(WEBP);
    expect(
      await prepareCover(pngFile(), { maxLength: MAX_PERSONA_COVER_LENGTH }),
    ).toBe(WEBP);
    expect(encode).toHaveBeenCalledTimes(2);
    encode.mockReturnValue(oversized);
    await expect(
      prepareCover(pngFile(), { maxLength: MAX_PERSONA_COVER_LENGTH }),
    ).rejects.toThrow("压缩后仍然过大");
  });

  it("只接受内嵌静态位图，拒绝外链、SVG、伪装格式和超过2MB的数据", () => {
    expect(validateCover("")).toBe(true);
    expect(isCoverImage(PNG)).toBe(true);
    expect(isCoverImage(WEBP)).toBe(true);
    for (const invalid of [
      "https://example.com/cover.png",
      "file:///C:/cover.png",
      "data:image/svg+xml;base64,PHN2Zy8+",
      PNG.replace("image/png", "image/jpeg"),
      "data:image/png;base64," + "A".repeat(2 * 1024 * 1024),
      "data:image/gif;base64," + btoa("GIF89a"),
      null,
    ])
      expect(validateCover(invalid)).toBe(false);
  });

  it("横幅按原比例缩小至1600宽，保留完整画面且不请求网络", async () => {
    imageSize(2400, 1200);
    const draw = canvasOutput();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await prepareCover(pngFile())).toBe(WEBP);
    expect(draw.mock.calls[0]?.slice(1)).toEqual([0, 0, 1600, 800]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("小图不放大，GIF导入后重编码静态图片", async () => {
    imageSize(600, 300);
    const draw = canvasOutput();
    expect(
      await prepareCover(
        new File(["GIF89a"], "旧封面.gif", { type: "image/gif" }),
      ),
    ).toBe(WEBP);
    expect(draw.mock.calls[0]?.slice(1)).toEqual([0, 0, 600, 300]);
  });

  it.each([
    "image/jpeg",
    "image/jpg",
    "image/x-png",
    "application/octet-stream",
    "",
  ])("按真实 PNG 内容导入错误或缺失的 MIME：%s", async (type) => {
    const sources = imageSize(600, 300);
    canvasOutput();
    const bytes = Uint8Array.from(atob(PNG.split(",")[1]!), (byte) =>
      byte.charCodeAt(0),
    );
    expect(await prepareCover(new File([bytes], "photo.jpg", { type }))).toBe(
      WEBP,
    );
    expect(sources[0]).toBe(PNG);
  });

  it.each([
    { mime: "image/jpeg", bytes: String.fromCharCode(255, 216, 255) },
    { mime: "image/webp", bytes: "RIFF0000WEBP" },
    { mime: "image/gif", bytes: "GIF89a" },
    { mime: "image/bmp", bytes: "BM" },
    { mime: "image/x-icon", bytes: String.fromCharCode(0, 0, 1, 0) },
    { mime: "image/avif", bytes: "0000ftypavif" },
    { mime: "image/heic", bytes: "0000ftypheic" },
    { mime: "image/tiff", bytes: String.fromCharCode(73, 73, 42, 0) },
    {
      mime: "image/svg+xml",
      bytes: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
    },
  ])(
    "设备可解码的 $mime 按真实内容加载后统一保存静态位图",
    async ({ mime, bytes }) => {
      const sources = imageSize(600, 300);
      canvasOutput();
      expect(
        await prepareCover(
          new File(
            [Uint8Array.from(bytes, (byte) => byte.charCodeAt(0))],
            "photo.png",
            { type: "image/png" },
          ),
        ),
      ).toBe(WEBP);
      expect(sources[0]).toBe(`data:${mime};base64,${btoa(bytes)}`);
    },
  );

  it("不受格式白名单限制，但设备解码失败的文件不能保存", async () => {
    const draw = canvasOutput();
    vi.stubGlobal(
      "Image",
      class {
        onerror?: () => void;
        set src(_value: string) {
          queueMicrotask(() => this.onerror?.());
        }
      },
    );
    for (const file of [
      new File(["not an image"], "fake.png", { type: "image/png" }),
      new File(["0000ftypheic"], "camera.heic", { type: "image/heic" }),
    ])
      await expect(prepareCover(file)).rejects.toThrow("当前设备无法读取");
    expect(draw).not.toHaveBeenCalled();
  });

  it("超限输出继续缩小，输入10MB和图片尺寸上限有效", async () => {
    await expect(
      prepareCover(
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], "大.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow("10 MB");
    imageSize(20000, 1);
    await expect(prepareCover(pngFile())).rejects.toThrow("尺寸无效或过大");
    imageSize(2400, 1200);
    const draw = canvasOutput();
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValueOnce(
        "data:image/png;base64," + "A".repeat(2 * 1024 * 1024),
      )
      .mockReturnValue(PNG);
    expect(await prepareCover(pngFile())).toBe(PNG);
    expect(draw.mock.calls[1]?.slice(1)).toEqual([0, 0, 1200, 600]);
  });

  it("封面设置持久化并随备份迁移，旧设置缺字段补空串", async () => {
    await repository.initialize();
    expect((await repository.getSettings()).userCover).toBe("");
    await repository.setSettings({ userCover: PNG });
    await repository.initialize();
    expect((await repository.getSettings()).userCover).toBe(PNG);
    const backup = await repository.exportData();
    await repository.setSettings({ userCover: "" });
    await repository.importData(backup);
    expect((await repository.getSettings()).userCover).toBe(PNG);
    const old = JSON.parse(backup);
    delete old.data.settings.userCover;
    expect(parseBackup(JSON.stringify(old)).settings.userCover).toBe("");
    await db.settings.put({ key: "preferences", value: old.data.settings });
    expect((await repository.getSettings()).userCover).toBe("");
    expect(
      migrateLegacy(JSON.stringify({ settings: { userCover: PNG } })).settings
        .userCover,
    ).toBe(PNG);
  });

  it("危险封面写入和导入失败时保留原封面", async () => {
    await repository.initialize();
    await repository.setSettings({ userCover: PNG });
    await expect(
      repository.setSettings({ userCover: "https://example.com/cover.png" }),
    ).rejects.toThrow("settings.userCover");
    const backup = JSON.parse(await repository.exportData());
    backup.data.settings.userCover = "data:image/svg+xml;base64,PHN2Zy8+";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "settings.userCover",
    );
    expect((await repository.getSettings()).userCover).toBe(PNG);
  });
});
