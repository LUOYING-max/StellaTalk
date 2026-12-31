import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backgroundMime,
  isDynamicBackground,
  isVideoBackground,
  prepareBackground,
  validateBackground,
  validatePersonaBackground,
} from "../src/core/media/background";
import {
  createCustomTheme,
  getThemeVariables,
  isCustomTheme,
} from "../src/core/themes";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";

const gif = readFileSync("tests/fixtures/background-loop.gif");
const mp4 = readFileSync("tests/fixtures/api-tutorial.mp4");
const webm = readFileSync("tests/fixtures/background-loop.webm");
const data = (bytes: Buffer, mime: string) =>
  `data:${mime};base64,${bytes.toString("base64")}`;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await db.delete();
});
describe("动态背景", () => {
  it("识别GIF、MP4、WebM并拒绝伪装签名、外部链接和截断文件", () => {
    for (const [bytes, mime] of [
      [gif, "image/gif"],
      [mp4, "video/mp4"],
      [webm, "video/webm"],
    ] as const) {
      expect(backgroundMime(data(bytes, mime))).toBe(mime);
      expect(validateBackground(data(bytes, mime))).toBe(true);
      expect(validatePersonaBackground(data(bytes, mime))).toBe(true);
    }
    for (const invalid of [
      "https://tracking.invalid/movie.mp4",
      "file:///cover.mp4",
      "data:image/gif;base64,R0lGODlh",
      data(gif, "video/mp4"),
      "data:video/mp4;base64,%%%%",
      "data:image/svg+xml;base64,PHN2Zz4=",
    ])
      expect(validateBackground(invalid)).toBe(false);
    expect(isVideoBackground(data(mp4, "video/mp4"))).toBe(true);
    expect(isVideoBackground(data(gif, "image/gif"))).toBe(false);
  });
  it("按真实文件内容识别动态，忽略设备MIME误报", async () => {
    expect(
      await isDynamicBackground(
        new File([gif], "wrong.jpg", { type: "image/jpeg" }),
      ),
    ).toBe(true);
    expect(
      await isDynamicBackground(
        new File([webm], "file", { type: "application/octet-stream" }),
      ),
    ).toBe(true);
    await expect(
      isDynamicBackground(
        new File(["<svg/>"], "fake.mp4", { type: "video/mp4" }),
      ),
    ).rejects.toThrow();
  });
  it("保留GIF全部帧原始字节，过大时不覆盖为静态图", async () => {
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 96;
        naturalHeight = 64;
        onload?: () => void;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const file = new File([gif], "loop.gif", { type: "image/gif" });
    expect(await prepareBackground(file)).toBe(data(gif, "image/gif"));
    await expect(prepareBackground(file, { maxLength: 100 })).rejects.toThrow(
      "动态背景不能超过",
    );
  });
  it("视频背景可随主题导出，并避免把视频地址作为CSS图片", () => {
    const theme = {
      ...createCustomTheme(),
      background: data(mp4, "video/mp4"),
    };
    expect(isCustomTheme(theme)).toBe(true);
    expect(getThemeVariables(theme)["--custom-theme-background"]).toBe("none");
    expect(
      isCustomTheme({ ...theme, background: "https://remote.invalid/a.mp4" }),
    ).toBe(false);
  });
  it("聊天、用户封面与伙伴封面随账号本地保存和完整备份恢复", async () => {
    await db.delete();
    await db.open();
    await repository.initialize();
    await seedTestPersonas();
    const persona = (await db.personas.toArray())[0]!;
    const background = data(mp4, "video/mp4");
    await repository.savePersona({ ...persona, cover: background });
    await repository.createConversation({
      id: "dynamic-chat",
      title: "动态背景",
      kind: "private",
      personaId: persona.id,
      chatBackground: data(gif, "image/gif"),
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
    });
    await repository.setSettings({ userCover: data(webm, "video/webm") });
    const backup = await repository.exportData();
    await db.personas.clear();
    await db.conversations.clear();
    await repository.importData(backup);
    expect((await db.personas.get(persona.id))?.cover).toBe(background);
    expect((await db.conversations.get("dynamic-chat"))?.chatBackground).toBe(
      data(gif, "image/gif"),
    );
    expect((await repository.getSettings()).userCover).toBe(
      data(webm, "video/webm"),
    );
  });
});
