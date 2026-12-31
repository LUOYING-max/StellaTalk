import { beforeEach, describe, expect, it, vi } from "vitest";
import { withAdminSession } from "../src/admin/session";
import { stickerPacksApi as api } from "../src/admin/sticker-packs-api";
vi.mock("../src/admin/session", () => ({
  withAdminSession: vi.fn().mockResolvedValue({}),
}));
beforeEach(() => vi.clearAllMocks());
describe("独立表情包后台API", () => {
  it("列表参数编码，所有调用复用AdminGrant会话包装", async () => {
    const abort = new AbortController();
    await api.list(
      { q: "中文 & ?", status: "draft", page: 2, size: 24 },
      abort.signal,
    );
    expect(withAdminSession).toHaveBeenCalledWith(
      "/admin/sticker-packs?q=%E4%B8%AD%E6%96%87+%26+%3F&status=draft&page=2&size=24",
      { signal: abort.signal },
    );
    await api.get("a/b", abort.signal);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/a%2Fb",
      { signal: abort.signal },
    );
  });
  it("创建、修改和逐图上传携带版本及稳定clientId，不自动发布", async () => {
    await api.create({ name: "包", description: "说明" });
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "包", description: "说明" }),
      }),
    );
    await api.update("id", { name: "包", description: "说明", revision: 3 });
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ name: "包", description: "说明", revision: 3 }),
      }),
    );
    const input = {
      clientId: "stable-id",
      name: "图片",
      tags: ["开心"],
      dataUrl: "data:image/png;base64,AA==",
      revision: 4,
    };
    await api.upload("id", input);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id/items",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(input),
        timeoutMs: 30000,
      }),
    );
  });
  it("发布、下架、删除图片和整包均携带精确修订，预览走私有接口", async () => {
    await api.publish("id", 5);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id/publish",
      expect.objectContaining({ method: "POST", body: '{"revision":5}' }),
    );
    await api.withdraw("id", 6);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id/withdraw",
      expect.objectContaining({ method: "POST", body: '{"revision":6}' }),
    );
    await api.remove("id", "a/b", 7);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id/items/a%2Fb?revision=7",
      expect.objectContaining({ method: "DELETE" }),
    );
    await api.content("id", "item");
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id/items/item/content",
      expect.any(Object),
    );
    await api.delete("id", 8);
    expect(withAdminSession).toHaveBeenLastCalledWith(
      "/admin/sticker-packs/id?revision=8",
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
