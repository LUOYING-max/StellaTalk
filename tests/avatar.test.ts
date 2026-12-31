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
  isAvatarImage,
  prepareAvatar,
  validateAvatar,
} from "../src/core/media/avatar";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { migrateLegacy } from "../src/data/repositories/migration";
import { parseBackup } from "../src/data/repositories/validation";
import { avatarCropRect } from "../src/core/media/avatar-crop";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const WEBP = `data:image/webp;base64,${btoa("RIFF\0\0\0\0WEBPVP8 ")}`;
const pngFile = () =>
  new File(
    [Uint8Array.from(atob(PNG.split(",")[1]!), (c) => c.charCodeAt(0))],
    "头像.png",
    {
      type: "image/png",
    },
  );

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await db.delete();
});

function mockImage(width = 512, height = 256, failed = false) {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = width;
      naturalHeight = height;
      onload?: () => void;
      onerror?: () => void;
      set src(_value: string) {
        queueMicrotask(() => (failed ? this.onerror?.() : this.onload?.()));
      }
    },
  );
}

describe("受控头像格式", () => {
  it("保留旧文字头像并只接受匹配格式头的内嵌位图", () => {
    for (const value of ["", "✦", "AI伙伴", "猫".repeat(1000)])
      expect(validateAvatar(value)).toBe(true);
    expect(isAvatarImage(PNG)).toBe(true);
    expect(isAvatarImage(WEBP)).toBe(true);
    expect(validateAvatar(PNG)).toBe(true);
    for (const value of [
      "猫".repeat(1001),
      "https://example.test/avatar.png",
      "//example.test/avatar.png",
      "C:\\Users\\头像.png",
      "./avatar.png",
      "avatars/avatar.png",
      "blob:https://example.test/id",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/png;base64,PHN2Zy8+",
      PNG.replace("image/png", "image/jpeg"),
      `${PNG} \n`,
      null,
      {},
    ]) {
      expect(validateAvatar(value)).toBe(false);
      expect(isAvatarImage(value)).toBe(false);
    }
  });

  it("拒绝超长、非规范base64及未支持的data参数", () => {
    expect(
      isAvatarImage(`data:image/png;base64,${"A".repeat(200 * 1024)}`),
    ).toBe(false);
    expect(
      isAvatarImage(PNG.replace(";base64,", ";charset=utf-8;base64,")),
    ).toBe(false);
    expect(isAvatarImage(PNG.replace(/=+$/, ""))).toBe(false);
    expect(isAvatarImage("data:image/png;base64,!!!!")).toBe(false);
  });
});

describe("本地图片处理", () => {
  it("按真实图片内容修正缺失或错误的MIME，不依赖扩展名", async () => {
    const sources: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 100;
        naturalHeight = 100;
        onload?: () => void;
        set src(value: string) {
          sources.push(value);
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(WEBP);
    const bytes = Uint8Array.from(atob(PNG.split(",")[1]!), (char) =>
      char.charCodeAt(0),
    );
    for (const type of ["", "application/octet-stream", "image/jpeg"]) {
      expect(
        await prepareAvatar(new File([bytes], "微信图片.jpg", { type })),
      ).toBe(WEBP);
    }
    expect(sources).toEqual([PNG, PNG, PNG]);
  });

  it("等待裁剪确认并按用户选择的缩放和位置编码", async () => {
    mockImage(800, 400);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(WEBP);
    let confirm!: (crop: { zoom: number; x: number; y: number }) => void;
    const choose = vi.fn(
      () =>
        new Promise<{ zoom: number; x: number; y: number }>((resolve) => {
          confirm = resolve;
        }),
    );
    const pending = prepareAvatar(pngFile(), choose);
    await vi.waitFor(() => expect(choose).toHaveBeenCalledTimes(1));
    expect(drawImage).not.toHaveBeenCalled();
    confirm({ zoom: 2, x: 1, y: 0.25 });
    expect(await pending).toBe(WEBP);
    expect(drawImage.mock.calls[0]?.slice(1)).toEqual([
      600, 50, 200, 200, 0, 0, 256, 256,
    ]);
  });

  it("裁剪取消不编码，缩放和位置限制在图片内部", async () => {
    mockImage();
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL");
    const cancel = new Error("取消");
    await expect(
      prepareAvatar(pngFile(), () => Promise.reject(cancel)),
    ).rejects.toBe(cancel);
    expect(encode).not.toHaveBeenCalled();
    expect(avatarCropRect(800, 400, { zoom: 10, x: 2, y: -1 })).toEqual({
      x: 700,
      y: 0,
      side: 100,
    });
    expect(avatarCropRect(800, 400, { zoom: 0, x: 0.5, y: 0.5 })).toEqual({
      x: 200,
      y: 0,
      side: 400,
    });
  });

  it("居中裁方图并仅返回本地重编码结果", async () => {
    mockImage();
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue(WEBP);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await prepareAvatar(pngFile())).toBe(WEBP);
    expect(drawImage.mock.calls[0]?.slice(1)).toEqual([
      128, 0, 256, 256, 0, 0, 256, 256,
    ]);
    expect(encode).toHaveBeenCalledWith("image/webp", 0.86);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("不支持WebP时接受PNG，并在超限后尝试128方图", async () => {
    mockImage();
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValueOnce(`data:image/png;base64,${"A".repeat(181 * 1024)}`)
      .mockReturnValue(PNG);
    expect(await prepareAvatar(pngFile())).toBe(PNG);
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[1]?.slice(-2)).toEqual([128, 128]);
  });

  it("类型、输入尺寸、伪装图片和解码失败给出中文错误", async () => {
    await expect(
      prepareAvatar(new File(["<svg/>"], "a.svg", { type: "image/svg+xml" })),
    ).rejects.toThrow("仅支持");
    await expect(
      prepareAvatar(new File([], "a.png", { type: "image/png" })),
    ).rejects.toThrow("不能为空");
    await expect(
      prepareAvatar(
        new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow("5 MB");
    await expect(
      prepareAvatar(new File(["<svg/>"], "a.png", { type: "image/png" })),
    ).rejects.toThrow("无法识别头像文件内容");
    mockImage(512, 256, true);
    await expect(prepareAvatar(pngFile())).rejects.toThrow("无法识别");
    mockImage(20000, 1);
    await expect(prepareAvatar(pngFile())).rejects.toThrow("尺寸无效或过大");
  });
});

describe("头像设置与备份兼容", () => {
  it("个人与伙伴头像保存、导出及导入后保留", async () => {
    await repository.initialize();
    expect((await repository.getSettings()).userAvatar).toBe("");
    await repository.setSettings({ userAvatar: PNG });
    const persona = (await db.personas.get("persona-stella"))!;
    await repository.savePersona({ ...persona, avatar: WEBP });
    const backup = await repository.exportData();
    expect(parseBackup(backup).settings.userAvatar).toBe(PNG);
    await repository.setSettings({ userAvatar: "" });
    await repository.importData(backup);
    expect((await repository.getSettings()).userAvatar).toBe(PNG);
    expect((await db.personas.get(persona.id))?.avatar).toBe(WEBP);
  });

  it("旧设置与v2备份缺头像时补空串，其他必填字段仍严格校验", async () => {
    await repository.initialize();
    const backup = JSON.parse(await repository.exportData());
    delete backup.data.settings.userAvatar;
    await db.settings.put({ key: "preferences", value: backup.data.settings });
    expect((await repository.getSettings()).userAvatar).toBe("");
    expect(parseBackup(JSON.stringify(backup)).settings.userAvatar).toBe("");
    delete backup.data.settings.enterToSend;
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(
      "settings.enterToSend",
    );
  });

  it("拒绝危险头像导入与写入且不覆盖原有数据", async () => {
    await repository.initialize();
    await repository.setSettings({ userAvatar: PNG });
    const backup = JSON.parse(await repository.exportData());
    backup.data.settings.userAvatar = "https://example.test/avatar.png";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "settings.userAvatar",
    );
    await expect(
      repository.setSettings({ userAvatar: "blob:private" }),
    ).rejects.toThrow("settings.userAvatar");
    backup.data.settings.userAvatar = PNG;
    backup.data.personas[0].avatar = "data:image/svg+xml;base64,PHN2Zy8+";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "personas.avatar",
    );
    expect((await repository.getSettings()).userAvatar).toBe(PNG);
  });

  it("旧版迁移保留受控图片和文字并拒绝危险来源", () => {
    const source = {
      personas: [{ id: "old", name: "伙伴", avatar: "✦" }],
      settings: { userAvatar: PNG },
    };
    expect(migrateLegacy(JSON.stringify(source)).personas[0]?.avatar).toBe("✦");
    expect(migrateLegacy(JSON.stringify(source)).settings.userAvatar).toBe(PNG);
    source.personas[0]!.avatar = PNG;
    expect(migrateLegacy(JSON.stringify(source)).personas[0]?.avatar).toBe(PNG);
    source.personas[0]!.avatar = "file:///private/avatar.png";
    expect(() => migrateLegacy(JSON.stringify(source))).toThrow(
      "personas.avatar",
    );
  });
});
