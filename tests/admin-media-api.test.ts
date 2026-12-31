import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "../src/admin/api";

const request = vi.hoisted(() => vi.fn());
vi.mock("../src/admin/session", () => ({ withAdminSession: request }));
beforeEach(() => request.mockReset());
describe("后台素材接口合同", () => {
  it("内置与宠物管理复用授权会话并编码路径和修订号", async () => {
    const item = { packId: "character-dusk-star", id: "image/a" };
    await adminApi.listBuiltinMedia({ q: "中文 &", page: 1 });
    await adminApi.updateBuiltinMedia(item, {
      name: "名称",
      category: "类别",
      tags: ["a b"],
      revision: 0,
    });
    await adminApi.deleteBuiltinMedia(item, 1);
    await adminApi.restoreBuiltinMedia(item, 2);
    await adminApi.getBuiltinMediaContent(item);
    await adminApi.pets({ status: "draft", q: "猫" });
    await adminApi.publishPet("a/b", 3);
    await adminApi.deletePet("a/b", 4);
    expect(request.mock.calls[0]![0]).toContain("q=%E4%B8%AD%E6%96%87+%26");
    expect(request.mock.calls[1]![0]).toBe(
      "/admin/media/builtins/character-dusk-star/image%2Fa",
    );
    expect(request.mock.calls[1]![1].body).toContain('"revision":0');
    expect(request.mock.calls[2]![0]).toBe(
      "/admin/media/builtins/character-dusk-star/image%2Fa?revision=1",
    );
    expect(request.mock.calls[3]![1].body).toBe('{"revision":2}');
    expect(request.mock.calls[4]![0]).toMatch(/\/content$/);
    expect(request.mock.calls[6]![0]).toBe("/admin/pets/a%2Fb/publish");
    expect(request.mock.calls[6]![1].body).toBe('{"revision":3}');
    expect(request.mock.calls[7]![0]).toBe("/admin/pets/a%2Fb?revision=4");
  });
  it("列表筛选分页通过URL参数编码", async () => {
    const signal = new AbortController().signal;
    await adminApi.media(
      {
        packId: "character-neon-chime",
        kind: "sticker",
        status: "draft",
        q: "你好 & 开心",
        page: 2,
      },
      signal,
    );
    const [path, options] = request.mock.calls[0]!;
    const url = new URL(path, "https://localhost");
    expect(url.pathname).toBe("/admin/media");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      packId: "character-neon-chime",
      kind: "sticker",
      status: "draft",
      q: "你好 & 开心",
      page: "2",
      size: "24",
    });
    expect(options.signal).toBe(signal);
  });
  it("变更提交修订号且私有内容复用管理员会话", async () => {
    await adminApi.mediaPacks();
    await adminApi.mediaContent("item/1");
    await adminApi.publishMedia("item/1", 5);
    await adminApi.withdrawMedia("item/1", 6);
    await adminApi.deleteMedia("item/1", 7);
    expect(request.mock.calls[0]![0]).toBe("/admin/media/packs");
    expect(request.mock.calls[1]![0]).toBe("/admin/media/item%2F1/content");
    expect(request.mock.calls[2]).toEqual([
      "/admin/media/item%2F1/publish",
      { method: "POST", body: '{"revision":5}', signal: undefined },
    ]);
    expect(request.mock.calls[3]).toEqual([
      "/admin/media/item%2F1/withdraw",
      { method: "POST", body: '{"revision":6}', signal: undefined },
    ]);
    expect(request.mock.calls[4]).toEqual([
      "/admin/media/item%2F1?revision=7",
      { method: "DELETE", signal: undefined },
    ]);
  });
});
