import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StickerPacksView from "../src/views/chat/stickers/StickerPacksView.vue";
import {
  downloadStickerPack,
  installedStickerPacks,
  loadStickerPackCatalog,
  type StickerPack,
} from "../src/core/media/sticker-packs";
import { repository } from "../src/data/repositories";
import { authState } from "../src/core/auth/session";
import { db } from "../src/data/db";
vi.mock("../src/core/media/sticker-packs", () => ({
  downloadStickerPack: vi.fn(),
  installedStickerPacks: vi.fn(),
  loadStickerPackCatalog: vi.fn(),
  stickerPackUrl: (path: string) => path,
}));
vi.mock("../src/core/auth/session", async (original) => ({
  ...(await original<object>()),
  authState: (await import("vue")).reactive({
    accessToken: "token",
    user: { id: "a" },
  }),
}));
const pack = {
  id: "basic",
  name: "基础包",
  description: "日常",
  revision: 1,
  updatedAt: "2026-11-19T12:00:00Z",
  coverUrl: "/cover.webp",
  itemCount: 2,
  byteSize: 500,
  items: [],
} as StickerPack;
const saved = {
  id: "basic",
  name: "基础包",
  revision: 1,
  itemCount: 2,
  installedAt: 1,
  mediaId: "none",
};
let view: VueWrapper | undefined;
beforeEach(() => {
  vi.spyOn(db.media, "get").mockResolvedValue(undefined);
  vi.mocked(installedStickerPacks).mockReset().mockResolvedValue([]);
  vi.mocked(loadStickerPackCatalog).mockReset().mockResolvedValue([pack]);
  vi.mocked(downloadStickerPack).mockReset().mockResolvedValue(undefined);
  vi.spyOn(repository, "removeStickerPack").mockResolvedValue(undefined);
  (authState as { accessToken: string }).accessToken = "token";
});
afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.restoreAllMocks();
});
async function mounted(disabled = false) {
  view = mount(StickerPacksView, { props: { disabled } });
  await flushPromises();
  return view;
}
describe("表情包下载与本机管理界面", () => {
  it("displays catalog size and installs with progress before reloading local ownership", async () => {
    const ui = await mounted();
    vi.mocked(downloadStickerPack).mockImplementation(async (_, options) => {
      options!.onProgress?.(1, 2);
      vi.mocked(installedStickerPacks).mockResolvedValue([saved]);
    });
    await ui.get('[aria-label="下载表情包 基础包"]').trigger("click");
    await flushPromises();
    expect(ui.text()).toContain("已下载 · 1 套");
    expect(ui.text()).toContain("2 个表情 · 已存本机");
    expect(
      ui.get('[aria-label="下载表情包 基础包"]').attributes("disabled"),
    ).toBeDefined();
  });
  it("keeps local deletion available when catalog fails or downloading is disabled", async () => {
    vi.mocked(installedStickerPacks).mockResolvedValue([saved]);
    vi.mocked(loadStickerPackCatalog).mockRejectedValue(new Error("离线"));
    const ui = await mounted(true);
    expect(ui.text()).toContain("2 个表情 · 已存本机");
    expect(ui.text()).toContain("离线");
    await ui.get('[aria-label="删除表情包 基础包"]').trigger("click");
    expect(repository.removeStickerPack).not.toHaveBeenCalled();
    await ui.get('[aria-label="取消删除表情包"]').trigger("click");
    expect(ui.find('[aria-label="确认删除 基础包"]').exists()).toBe(false);
    await ui.get('[aria-label="删除表情包 基础包"]').trigger("click");
    vi.mocked(installedStickerPacks).mockResolvedValue([]);
    await ui.get('[aria-label="确认删除 基础包"]').trigger("click");
    await flushPromises();
    expect(repository.removeStickerPack).toHaveBeenCalledWith(
      "basic",
      expect.objectContaining({ current: expect.any(Function) }),
    );
    expect(ui.text()).toContain("聊天记录中的表情仍保留");
  });
  it("enables newer revisions and preserves local entries on failure", async () => {
    vi.mocked(installedStickerPacks).mockResolvedValue([saved]);
    vi.mocked(loadStickerPackCatalog).mockResolvedValue([
      { ...pack, revision: 2 },
    ]);
    vi.mocked(downloadStickerPack).mockRejectedValue(new Error("校验失败"));
    const ui = await mounted();
    expect(ui.get('[aria-label="下载表情包 基础包"]').text()).toContain("更新");
    await ui.get('[aria-label="下载表情包 基础包"]').trigger("click");
    await flushPromises();
    expect(ui.text()).toContain("校验失败");
    expect(ui.text()).toContain("已下载 · 1 套");
  });
  it("marks a partially retained pack and offers restoring the current version", async () => {
    vi.mocked(installedStickerPacks).mockResolvedValue([
      { ...saved, itemCount: 1, totalItems: 2 },
    ]);
    const ui = await mounted();
    expect(ui.text()).toContain("本机保留 1 / 2 个表情");
    expect(ui.get('[aria-label="下载表情包 基础包"]').text()).toBe("补全");
    expect(
      ui.get('[aria-label="下载表情包 基础包"]').attributes("disabled"),
    ).toBeUndefined();
  });
  it("aborts an unfinished download when leaving and invalidates its scope on account change", async () => {
    let signal: AbortSignal | undefined, current: (() => boolean) | undefined;
    vi.mocked(downloadStickerPack).mockImplementation((_, options) => {
      signal = options?.signal;
      current = options?.current;
      return new Promise(() => {});
    });
    const ui = await mounted();
    await ui.get('[aria-label="下载表情包 基础包"]').trigger("click");
    expect(current?.()).toBe(true);
    (authState as { accessToken: string }).accessToken = "other";
    await flushPromises();
    expect(signal?.aborted).toBe(true);
    expect(current?.()).toBe(false);
    await ui.get('[aria-label="下载表情包 基础包"]').trigger("click");
    ui.unmount();
    view = undefined;
    expect(signal?.aborted).toBe(true);
    expect(current?.()).toBe(false);
  });
});
