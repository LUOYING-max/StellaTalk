import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BuiltinMediaManager from "../src/admin/components/BuiltinMediaManager.vue";
import { AdminApiError } from "../src/admin/http";
import type { AdminBuiltinMedia } from "../src/admin/types";

const api = vi.hoisted(() => ({
  listBuiltinMedia: vi.fn(),
  updateBuiltinMedia: vi.fn(),
  deleteBuiltinMedia: vi.fn(),
  restoreBuiltinMedia: vi.fn(),
  getBuiltinMediaContent: vi.fn(),
}));
const images = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock("../src/admin/api", () => ({ adminApi: api }));
vi.mock("../src/core/media/cover", async (original) => ({
  ...(await original<typeof import("../src/core/media/cover")>()),
  prepareCover: images.prepare,
}));
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const item: AdminBuiltinMedia = {
  id: "image-01",
  packId: "character-dusk-star",
  kind: "image",
  name: "午后散步",
  category: "日常",
  tags: ["开心 微笑", "午后"],
  hidden: false,
  revision: 0,
  url: "/media-packs/character-dusk-star/images/image-01.png",
  width: 1,
  height: 1,
  byteSize: 68,
};
const packs = [
  { id: item.packId, name: "暮星", imageCount: 10, stickerCount: 8 },
];
let wrapper: VueWrapper | undefined;
async function mounted() {
  wrapper = mount(BuiltinMediaManager, {
    props: { packs },
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            '<section class="test-dialog"><h2>{{ title }}</h2><button class="close-dialog" :disabled="busy" @click="$emit(\'close\')">关闭</button><slot/><slot name="footer"/></section>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}
async function expand(view: VueWrapper) {
  view.get<HTMLDetailsElement>("details").element.open = true;
  await view.get("details").trigger("toggle");
  await flushPromises();
}
function button(view: VueWrapper, label: string) {
  const result = view.findAll("button").find((entry) => entry.text() === label);
  if (!result) throw new Error("Missing button: " + label);
  return result;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  return {
    promise: new Promise<T>((done) => {
      resolve = done;
    }),
    resolve: (value: T) => resolve(value),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  api.listBuiltinMedia.mockResolvedValue({
    items: [item],
    total: 1,
    page: 0,
    size: 24,
  });
  api.getBuiltinMediaContent.mockResolvedValue({ dataUrl: png });
  api.updateBuiltinMedia.mockResolvedValue({ ...item, revision: 1 });
  api.restoreBuiltinMedia.mockResolvedValue({ ...item, revision: 2 });
  api.deleteBuiltinMedia.mockResolvedValue(undefined);
  images.prepare.mockResolvedValue(png);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("内置素材覆盖管理", () => {
  it("只在展开目录后按24条分页读取，保持现有角色数量概览", async () => {
    const view = await mounted();
    expect(view.text()).toContain("10 图片 · 8 表情");
    expect(api.listBuiltinMedia).not.toHaveBeenCalled();
    await expand(view);
    expect(api.listBuiltinMedia).toHaveBeenCalledWith(
      { packId: "", kind: "", q: "", page: 0, size: 24 },
      expect.any(AbortSignal),
    );
    expect(view.get(".builtin-item").text()).toContain("午后散步");
    expect(api.getBuiltinMediaContent).not.toHaveBeenCalled();
  });
  it("名称分类标签编辑携带旧版本，保留标签中的空格且不误上传原图", async () => {
    const view = await mounted();
    await expand(view);
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    expect(
      view.get<HTMLImageElement>(".builtin-preview").attributes("src"),
    ).toBe(png);
    await view.get("#builtin-name").setValue("夜晚散步");
    await view.get("#builtin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.updateBuiltinMedia).toHaveBeenCalledWith(
      item,
      {
        name: "夜晚散步",
        category: "日常",
        tags: ["开心 微笑", "午后"],
        revision: 0,
      },
      expect.any(AbortSignal),
    );
    expect(view.find(".test-dialog").exists()).toBe(false);
    expect(view.text()).toContain("内置素材已更新");
  });
  it("替换图片需保存才生效，取消不写入；空标签阻止保存", async () => {
    const view = await mounted();
    await expand(view);
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    const input = view.get<HTMLInputElement>("#builtin-image");
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["pixels"], "preview.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await flushPromises();
    expect(api.updateBuiltinMedia).not.toHaveBeenCalled();
    await view.get("#builtin-tags").setValue("，  ");
    await view.get("#builtin-media-editor").trigger("submit");
    expect(view.get("[role=alert]").text()).toContain("请填写名称、分类和标签");
    await view.get("#builtin-tags").setValue("开心，开心，新图");
    await view.get("#builtin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.updateBuiltinMedia.mock.calls[0]?.[1]).toMatchObject({
      tags: ["开心", "新图"],
      dataUrl: png,
      revision: 0,
    });
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    await button(view, "取消").trigger("click");
    expect(api.updateBuiltinMedia).toHaveBeenCalledTimes(1);
  });
  it("先选有效替换图再选坏文件时，保留上次预览及待保存的替换图", async () => {
    const view = await mounted();
    await expand(view);
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    const input = view.get<HTMLInputElement>("#builtin-image");
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["pixels"], "valid.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await flushPromises();
    images.prepare.mockRejectedValueOnce(new Error("图片已损坏"));
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["bad"], "bad.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await flushPromises();
    expect(view.get("[role=alert]").text()).toContain("图片已损坏");
    expect(view.get(".builtin-preview").attributes("src")).toBe(png);
    await view.get("#builtin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.updateBuiltinMedia.mock.calls[0]?.[1]).toMatchObject({
      dataUrl: png,
      revision: 0,
    });
  });
  it("删除先确认并带版本，恢复再次确认，取消没有副作用", async () => {
    const view = await mounted();
    await expand(view);
    await button(view, "删除内置素材").trigger("click");
    expect(view.get(".test-dialog").text()).toContain(
      "已有聊天中的图片仍然保留",
    );
    expect(api.deleteBuiltinMedia).not.toHaveBeenCalled();
    await button(view, "取消").trigger("click");
    await button(view, "删除内置素材").trigger("click");
    await button(view, "确认删除").trigger("click");
    await flushPromises();
    expect(api.deleteBuiltinMedia).toHaveBeenCalledWith(
      item,
      0,
      expect.any(AbortSignal),
    );
    await button(view, "恢复原始素材").trigger("click");
    await button(view, "确认恢复").trigger("click");
    await flushPromises();
    expect(api.restoreBuiltinMedia).toHaveBeenCalledWith(
      item,
      0,
      expect.any(AbortSignal),
    );
  });
  it("版本冲突保留草稿并阻止重复提交，关闭重开可恢复", async () => {
    api.updateBuiltinMedia.mockRejectedValueOnce(
      new AdminApiError("请刷新", "MEDIA_CONFLICT", 409),
    );
    const view = await mounted();
    await expand(view);
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    await view.get("#builtin-name").setValue("尚未提交");
    await view.get("#builtin-media-editor").trigger("submit");
    await flushPromises();
    expect(view.get<HTMLInputElement>("#builtin-name").element.value).toBe(
      "尚未提交",
    );
    expect(view.get("[role=alert]").text()).toContain("其他管理员修改");
    expect(button(view, "保存内置素材").attributes("disabled")).toBeDefined();
    await view.get("#builtin-media-editor").trigger("submit");
    expect(api.updateBuiltinMedia).toHaveBeenCalledTimes(1);
    await view.get(".close-dialog").trigger("click");
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    expect(button(view, "保存内置素材").attributes("disabled")).toBeUndefined();
  });
  it("关闭后过期的预览不写入下一个编辑器，卸载取消请求", async () => {
    const stale = deferred<{ dataUrl: string }>();
    api.getBuiltinMediaContent.mockReturnValueOnce(stale.promise);
    const view = await mounted();
    await expand(view);
    await button(view, "编辑内置素材").trigger("click");
    const signal = api.getBuiltinMediaContent.mock.calls[0]?.[1] as AbortSignal;
    await view.get(".close-dialog").trigger("click");
    expect(signal.aborted).toBe(true);
    await button(view, "编辑内置素材").trigger("click");
    await flushPromises();
    stale.resolve({ dataUrl: "bad-stale-preview" });
    await flushPromises();
    expect(view.get(".builtin-preview").attributes("src")).toBe(png);
    expect(view.find("[role=alert]").exists()).toBe(false);
    const activeSignal = api.getBuiltinMediaContent.mock
      .calls[1]?.[1] as AbortSignal;
    view.unmount();
    wrapper = undefined;
    expect(activeSignal.aborted).toBe(true);
  });
  it("筛选与搜索重置页码；读取失败可重试", async () => {
    api.listBuiltinMedia.mockRejectedValueOnce(new Error("暂时不可用"));
    const view = await mounted();
    await expand(view);
    expect(view.get("[role=alert]").text()).toContain("暂时不可用");
    await button(view, "重新加载").trigger("click");
    await flushPromises();
    await view.get("[aria-label='内置素材所属角色']").setValue(item.packId);
    await flushPromises();
    await view.get("[aria-label='搜索内置素材']").setValue("午后");
    await view.get("form.builtin-controls").trigger("submit");
    await flushPromises();
    expect(api.listBuiltinMedia.mock.calls.at(-1)?.[0]).toMatchObject({
      packId: item.packId,
      q: "午后",
      page: 0,
    });
    expect(view.get(".builtin-item").text()).toContain("午后散步");
  });
});
