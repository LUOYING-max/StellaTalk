import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MediaView from "../src/admin/views/MediaView.vue";
import { AdminApiError } from "../src/admin/http";
import type { AdminMedia, AdminMediaPage } from "../src/admin/types";

const api = vi.hoisted(() => ({
  mediaPacks: vi.fn(),
  media: vi.fn(),
  mediaDetail: vi.fn(),
  mediaContent: vi.fn(),
  createMedia: vi.fn(),
  updateMedia: vi.fn(),
  publishMedia: vi.fn(),
  withdrawMedia: vi.fn(),
  deleteMedia: vi.fn(),
}));
const image = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock("../src/admin/api", () => ({ adminApi: api }));
vi.mock("../src/core/media/cover", async (original) => ({
  ...(await original<typeof import("../src/core/media/cover")>()),
  prepareCover: image.prepare,
}));
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const item: AdminMedia = {
  id: "managed-1",
  packId: "character-neon-chime",
  kind: "image",
  name: "海边夜晚",
  category: "旅行",
  tags: ["海边", "夜晚"],
  status: "draft",
  revision: 3,
  mimeType: "image/png",
  byteSize: 68,
  width: 1,
  height: 1,
  sha256: "a".repeat(64),
  createdAt: "2026-11-16T00:00:00Z",
  updatedAt: "2026-11-16T00:00:00Z",
  url: null,
};
const packs = [
  { id: "character-neon-chime", name: "霓音", imageCount: 10, stickerCount: 10 },
  { id: "character-snowbell", name: "雪铃", imageCount: 8, stickerCount: 7 },
];
function page(items = [item], total = items.length, index = 0): AdminMediaPage {
  return { items, total, page: index, size: 24 };
}
let wrapper: VueWrapper | undefined;
async function mounted() {
  wrapper = mount(MediaView, {
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            '<section class="test-dialog"><h2>{{ title }}</h2><button aria-label="关闭测试弹窗" :disabled="busy" @click="$emit(\'close\')">关闭</button><slot/><slot name="footer"/></section>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}
function button(view: VueWrapper, text: string) {
  const found = view.findAll("button").find((entry) => entry.text() === text);
  if (!found) throw new Error("Button not found: " + text);
  return found;
}
async function upload(
  view: VueWrapper,
  files = [new File(["pixels"], "开心.png", { type: "image/png" })],
) {
  const input = view.get<HTMLInputElement>("#admin-media-file");
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: files,
  });
  await input.trigger("change");
  await flushPromises();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  api.mediaPacks.mockResolvedValue({ items: packs });
  api.media.mockResolvedValue(page());
  api.mediaContent.mockResolvedValue({ dataUrl: png });
  api.createMedia.mockResolvedValue(item);
  api.updateMedia.mockResolvedValue({ ...item, revision: 4 });
  api.publishMedia.mockResolvedValue({
    ...item,
    status: "published",
    revision: 4,
  });
  api.withdrawMedia.mockResolvedValue({
    ...item,
    status: "withdrawn",
    revision: 4,
  });
  api.deleteMedia.mockResolvedValue(undefined);
  image.prepare.mockResolvedValue(png);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("后台图片与表情管理", () => {
  it("区分内置只读数量和后台素材，初始按24条分页请求", async () => {
    const view = await mounted();
    expect(api.media).toHaveBeenCalledWith(
      { packId: "", kind: "", status: "", q: "", page: 0, size: 24 },
      expect.any(AbortSignal),
    );
    expect(view.get(".admin-media-builtins").text()).toContain(
      "内置素材目录 · 2 个角色",
    );
    expect(view.get(".admin-media-builtins").text()).toContain(
      "10 图片 · 10 表情",
    );
    expect(view.findAll(".admin-media-item")).toHaveLength(1);
    expect(api.mediaContent).not.toHaveBeenCalled();
  });
  it("压缩上传、去重标签并保存为草稿，不自动发布", async () => {
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(view);
    expect(image.prepare).toHaveBeenCalledWith(expect.any(File), {
      maxLength: Math.floor(((140 * 1024 - 32) * 4) / 3),
      inputTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    await view.get("#admin-media-kind").setValue("sticker");
    await view.get("#admin-media-category").setValue("情绪");
    await view.get("#admin-media-tags").setValue("开心，打招呼 开心");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia).toHaveBeenCalledWith(
      {
        packId: packs[0]!.id,
        kind: "sticker",
        name: "开心",
        category: "情绪",
        tags: ["开心", "打招呼"],
        dataUrl: png,
      },
      expect.any(AbortSignal),
    );
    expect(api.publishMedia).not.toHaveBeenCalled();
    expect(view.text()).toContain(
      "素材已保存。预览并确认发布后，用户才可使用。",
    );
  });
  it("单图名称和默认标签取完整文件名，保留空格和连接符", async () => {
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    expect(
      view.get<HTMLInputElement>("#admin-media-file").element.multiple,
    ).toBe(true);
    await upload(view, [
      new File(["pixels"], " 开心-猫咪_午后 微笑.PNG", { type: "image/png" }),
    ]);
    expect(view.get<HTMLInputElement>("#admin-media-name").element.value).toBe(
      "开心-猫咪_午后 微笑",
    );
    expect(view.get<HTMLInputElement>("#admin-media-tags").element.value).toBe(
      "开心-猫咪_午后 微笑",
    );
    await view.get("#admin-media-category").setValue("日常");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia.mock.calls[0]?.[0]).toMatchObject({
      name: "开心-猫咪_午后 微笑",
      tags: ["开心-猫咪_午后 微笑"],
    });
  });

  it("多图逐张保存，分别读取文件名且使用统一角色、类型和分类", async () => {
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(view, [
      new File(["first"], "开心-猫咪.jpg", { type: "image/jpeg" }),
      new File(["second"], "星空_晚安 微笑.webp", { type: "image/webp" }),
    ]);
    expect(view.find("#admin-media-name").exists()).toBe(false);
    expect(view.findAll(".admin-media-batch-list li")).toHaveLength(2);
    expect(image.prepare).not.toHaveBeenCalled();
    await view.get("#admin-media-kind").setValue("sticker");
    await view.get("#admin-media-pack").setValue(packs[1]!.id);
    await view.get("#admin-media-category").setValue("情绪");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia).toHaveBeenCalledTimes(2);
    expect(api.createMedia.mock.calls.map(([value]) => value)).toEqual([
      {
        packId: packs[1]!.id,
        kind: "sticker",
        category: "情绪",
        name: "开心-猫咪",
        tags: ["开心-猫咪"],
        dataUrl: png,
      },
      {
        packId: packs[1]!.id,
        kind: "sticker",
        category: "情绪",
        name: "星空_晚安 微笑",
        tags: ["星空_晚安 微笑"],
        dataUrl: png,
      },
    ]);
    expect(view.get(".admin-media-batch-summary").text()).toContain(
      "已保存 2 / 2",
    );
    expect(view.findAll('[data-status="saved"]')).toHaveLength(2);
    expect(button(view, "全部已保存").attributes("disabled")).toBeDefined();
    expect(api.publishMedia).not.toHaveBeenCalled();
    await button(view, "完成").trigger("click");
    expect(view.find(".test-dialog").exists()).toBe(false);
  });

  it("批量部分失败后仅重试未保存项，已成功草稿不重复提交", async () => {
    api.createMedia
      .mockResolvedValueOnce(item)
      .mockRejectedValueOnce(new Error("第二张网络中断"))
      .mockResolvedValueOnce(item);
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(
      view,
      ["第一张", "第二张", "第三张"].map(
        (name) => new File([name], `${name}.png`, { type: "image/png" }),
      ),
    );
    await view.get("#admin-media-category").setValue("日常");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia).toHaveBeenCalledTimes(3);
    expect(view.get(".admin-media-batch-summary").text()).toContain(
      "已保存 2 / 3",
    );
    expect(view.text()).toContain("第二张网络中断");
    for (const selector of [
      "#admin-media-file",
      "#admin-media-pack",
      "#admin-media-kind",
      "#admin-media-category",
    ])
      expect(view.get(selector).attributes("disabled")).toBeDefined();
    expect(button(view, "重试未保存项").attributes("disabled")).toBeUndefined();
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia.mock.calls.map(([value]) => value.name)).toEqual([
      "第一张",
      "第二张",
      "第三张",
      "第二张",
    ]);
    expect(image.prepare).toHaveBeenCalledTimes(3);
    expect(view.get(".admin-media-batch-summary").text()).toContain(
      "已保存 3 / 3",
    );
    expect(view.text()).not.toContain("第二张网络中断");
    await view.get("#admin-media-editor").trigger("submit");
    expect(api.createMedia).toHaveBeenCalledTimes(4);
  });

  it("单张处理失败不会阻止其他图片，可单独重试失败项", async () => {
    image.prepare
      .mockRejectedValueOnce(new Error("暂时无法读取第一张"))
      .mockResolvedValueOnce(png);
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(
      view,
      ["第一张", "第二张"].map(
        (name) => new File([name], `${name}.png`, { type: "image/png" }),
      ),
    );
    await view.get("#admin-media-category").setValue("日常");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.createMedia.mock.calls.map(([value]) => value.name)).toEqual([
      "第二张",
    ]);
    expect(view.text()).toContain("暂时无法读取第一张");
    await view.get('[data-status="error"] button').trigger("click");
    await flushPromises();
    expect(api.createMedia.mock.calls.map(([value]) => value.name)).toEqual([
      "第二张",
      "第一张",
    ]);
    expect(image.prepare).toHaveBeenCalledTimes(3);
    expect(view.get(".admin-media-batch-summary").text()).toContain(
      "已保存 2 / 2",
    );
  });

  it("批量保存中显示当前项，禁止重复提交，卸载后停止后续上传", async () => {
    const pending = deferred<AdminMedia>();
    api.createMedia.mockReturnValueOnce(pending.promise);
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(
      view,
      ["第一张", "第二张"].map(
        (name) => new File([name], `${name}.png`, { type: "image/png" }),
      ),
    );
    await view.get("#admin-media-category").setValue("日常");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(view.get('[data-status="uploading"]').text()).toContain("第一张");
    expect(view.get('[data-status="pending"]').text()).toContain("第二张");
    expect(button(view, "保存中…").attributes("disabled")).toBeDefined();
    await view.get("#admin-media-editor").trigger("submit");
    expect(api.createMedia).toHaveBeenCalledOnce();
    const signal = api.createMedia.mock.calls[0]![1] as AbortSignal;
    view.unmount();
    wrapper = undefined;
    expect(signal.aborted).toBe(true);
    pending.resolve(item);
    await flushPromises();
    expect(api.createMedia).toHaveBeenCalledOnce();
    expect(api.media).toHaveBeenCalledOnce();
  });

  it("自动文件名标签遵守40字上限，编辑图片仍保留单选和原标签", async () => {
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await upload(view, [
      new File(["pixels"], `${"长".repeat(55)}.png`, { type: "image/png" }),
    ]);
    expect(view.get<HTMLInputElement>("#admin-media-tags").element.value).toBe(
      "长".repeat(40),
    );
    await button(view, "取消").trigger("click");
    api.mediaContent.mockResolvedValueOnce({ dataUrl: png });
    await button(view, "编辑").trigger("click");
    await flushPromises();
    expect(
      view.get<HTMLInputElement>("#admin-media-file").element.multiple,
    ).toBe(false);
    await upload(view, [
      new File(["pixels"], "新名称-不改标签.png", { type: "image/png" }),
    ]);
    expect(view.get<HTMLInputElement>("#admin-media-name").element.value).toBe(
      item.name,
    );
    expect(view.get<HTMLInputElement>("#admin-media-tags").element.value).toBe(
      item.tags.join("，"),
    );
  });

  it("拒绝没有图片或标签的提交，显示文件处理错误", async () => {
    const view = await mounted();
    await button(view, "添加素材").trigger("click");
    await view.get("#admin-media-name").setValue("草稿");
    await view.get("#admin-media-category").setValue("情绪");
    await view.get("#admin-media-editor").trigger("submit");
    expect(view.text()).toContain("请填写 1–24 个标签");
    await view.get("#admin-media-tags").setValue("开心");
    await view.get("#admin-media-editor").trigger("submit");
    expect(view.text()).toContain("请先选择一张图片");
    image.prepare.mockRejectedValueOnce(
      new Error("文件内容与允许的图片格式不符"),
    );
    await upload(view);
    expect(view.text()).toContain("文件内容与允许的图片格式不符");
    expect(api.createMedia).not.toHaveBeenCalled();
  });
  it("编辑草稿沿用修订号，不替换未改动的图片", async () => {
    const view = await mounted();
    await button(view, "编辑").trigger("click");
    await flushPromises();
    expect(view.get(".admin-media-editor-preview img").attributes("src")).toBe(
      png,
    );
    await view.get("#admin-media-name").setValue("夜晚看海");
    await view.get("#admin-media-editor").trigger("submit");
    await flushPromises();
    expect(api.updateMedia).toHaveBeenCalledWith(
      item.id,
      {
        packId: item.packId,
        kind: item.kind,
        name: "夜晚看海",
        category: item.category,
        tags: item.tags,
        revision: 3,
      },
      expect.any(AbortSignal),
    );
  });
  it("发布需要明确确认并提交当前修订号", async () => {
    const view = await mounted();
    await button(view, "发布").trigger("click");
    expect(api.publishMedia).not.toHaveBeenCalled();
    expect(view.text()).toContain("请确认图片、角色、名称和标签已经核对");
    await button(view, "确认发布").trigger("click");
    await flushPromises();
    expect(api.publishMedia).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
  });
  it("已发布素材只能先下架，说明历史聊天和动态仍会保留", async () => {
    api.media.mockResolvedValue(page([{ ...item, status: "published" }]));
    const view = await mounted();
    expect(
      view
        .findAll("button")
        .some((entry) => ["编辑", "删除", "发布"].includes(entry.text())),
    ).toBe(false);
    await button(view, "下架").trigger("click");
    expect(view.text()).toContain("已发送到聊天和动态中的图片会继续保留");
    expect(api.withdrawMedia).not.toHaveBeenCalled();
    await button(view, "确认下架").trigger("click");
    await flushPromises();
    expect(api.withdrawMedia).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
  });
  it("删除需确认，成功后刷新列表", async () => {
    const view = await mounted();
    await button(view, "删除").trigger("click");
    expect(api.deleteMedia).not.toHaveBeenCalled();
    await button(view, "确认删除").trigger("click");
    await flushPromises();
    expect(api.deleteMedia).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
    expect(api.media).toHaveBeenCalledTimes(2);
  });
  it("409冲突停止重复提交，只有明确刷新才重新读取", async () => {
    api.publishMedia.mockRejectedValueOnce(
      new AdminApiError("修订冲突", "MEDIA_CONFLICT", 409),
    );
    const view = await mounted();
    await button(view, "发布").trigger("click");
    await button(view, "确认发布").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("素材已被其他管理员修改");
    expect(button(view, "确认发布").attributes("disabled")).toBeDefined();
    expect(api.publishMedia).toHaveBeenCalledTimes(1);
    await button(view, "关闭并刷新列表").trigger("click");
    await flushPromises();
    expect(api.media).toHaveBeenCalledTimes(2);
    expect(view.find(".test-dialog").exists()).toBe(false);
  });
  it("私有预览使用授权请求取得data URL，不直接使用服务端URL", async () => {
    api.media.mockResolvedValue(
      page([{ ...item, url: "https://outside.invalid/file.svg" }]),
    );
    const view = await mounted();
    await button(view, "预览").trigger("click");
    await flushPromises();
    expect(api.mediaContent).toHaveBeenCalledWith(
      item.id,
      expect.any(AbortSignal),
    );
    expect(view.get(".admin-media-preview img").attributes("src")).toBe(png);
    await view.get('[aria-label="关闭测试弹窗"]').trigger("click");
    api.mediaContent.mockResolvedValueOnce({
      dataUrl: "https://outside.invalid/file.svg",
    });
    await button(view, "预览").trigger("click");
    await flushPromises();
    expect(view.find(".admin-media-preview img").exists()).toBe(false);
    expect(view.text()).toContain("素材预览格式无效");
  });
  it.each(["MEDIA_DUPLICATE", "MEDIA_CAPACITY"])(
    "%s不误判为修订冲突，保留编辑和重试能力",
    async (code) => {
      api.createMedia.mockRejectedValueOnce(
        new AdminApiError("该角色已有相同素材，请更换图片或角色。", code, 409),
      );
      const view = await mounted();
      await button(view, "添加素材").trigger("click");
      await upload(view);
      await view.get("#admin-media-category").setValue("情绪");
      await view.get("#admin-media-tags").setValue("开心");
      await view.get("#admin-media-editor").trigger("submit");
      await flushPromises();
      expect(view.text()).toContain("该角色已有相同素材，请更换图片或角色。");
      expect(view.text()).not.toContain("素材已被其他管理员修改");
      expect(button(view, "保存草稿").attributes("disabled")).toBeUndefined();
      expect(
        view.get("#admin-media-file").attributes("disabled"),
      ).toBeUndefined();
      await view.get("#admin-media-pack").setValue(packs[1]!.id);
      await view.get("#admin-media-editor").trigger("submit");
      await flushPromises();
      expect(api.createMedia).toHaveBeenCalledTimes(2);
      expect(api.createMedia.mock.calls[1]![0].packId).toBe(packs[1]!.id);
    },
  );
  it("筛选取消旧请求，迟到的响应不能覆盖新结果", async () => {
    const view = await mounted();
    const slow = deferred<AdminMediaPage>();
    api.media.mockImplementationOnce(() => slow.promise);
    await view.get('[aria-label="素材类型"]').setValue("sticker");
    const oldSignal = api.media.mock.calls[1]![1] as AbortSignal;
    api.media.mockResolvedValueOnce(
      page([{ ...item, name: "最新草稿", kind: "sticker" }]),
    );
    await view.get('[aria-label="发布状态"]').setValue("draft");
    await flushPromises();
    expect(oldSignal.aborted).toBe(true);
    slow.resolve(page([{ ...item, name: "过时结果" }]));
    await flushPromises();
    expect(view.text()).toContain("最新草稿");
    expect(view.text()).not.toContain("过时结果");
  });
  it("关闭编辑器时忽略尚未完成的图片处理", async () => {
    const view = await mounted();
    const pending = deferred<string>();
    image.prepare.mockReturnValueOnce(pending.promise);
    await button(view, "添加素材").trigger("click");
    const input = view.get<HTMLInputElement>("#admin-media-file");
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["pixels"], "图片.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await button(view, "取消").trigger("click");
    pending.resolve(png);
    await flushPromises();
    await button(view, "添加素材").trigger("click");
    expect(view.find(".admin-media-editor-preview img").exists()).toBe(false);
    expect(view.get<HTMLInputElement>("#admin-media-name").element.value).toBe(
      "",
    );
  });
  it("读取失败保留上次结果，可显式重试", async () => {
    const view = await mounted();
    api.media.mockRejectedValueOnce(new Error("网络不可用"));
    await view.get('[aria-label="刷新素材列表"]').trigger("click");
    await flushPromises();
    expect(view.text()).toContain("当前显示上次加载的结果");
    expect(view.findAll(".admin-media-item")).toHaveLength(1);
    await button(view, "重试").trigger("click");
    await flushPromises();
    expect(api.media).toHaveBeenCalledTimes(3);
    expect(view.text()).not.toContain("网络不可用");
  });
});
