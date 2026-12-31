import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import StickerPackManager from "../src/admin/components/StickerPackManager.vue";
import type {
  AdminStickerPackDetail,
  AdminStickerUpload,
} from "../src/admin/sticker-packs-types";
import { AdminApiError } from "../src/admin/http";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  content: vi.fn(),
  publish: vi.fn(),
  withdraw: vi.fn(),
  delete: vi.fn(),
}));
const prepare = vi.hoisted(() => vi.fn());
vi.mock("../src/admin/sticker-packs-api", () => ({ stickerPacksApi: api }));
vi.mock("../src/core/media/cover", async (original) => ({
  ...(await original<typeof import("../src/core/media/cover")>()),
  prepareCover: prepare,
}));
const id = "11111111-2222-4333-8444-555555555555";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const initial = (): AdminStickerPackDetail => ({
  pack: {
    id,
    name: "我的表情包",
    description: "说明",
    status: "draft",
    revision: 1,
    itemCount: 0,
    byteSize: 0,
    coverUrl: null,
    createdAt: "2026-11-19T00:00:00Z",
    updatedAt: "2026-11-19T00:00:00Z",
  },
  items: [],
});
let remote: AdminStickerPackDetail;
let view: VueWrapper | undefined;
const clone = () =>
  JSON.parse(JSON.stringify(remote)) as AdminStickerPackDetail;
function uploaded(_id: string, input: AdminStickerUpload) {
  remote.items.push({
    id: `item-${remote.items.length + 1}`,
    name: input.name,
    tags: input.tags,
    mimeType: "image/png",
    byteSize: 68,
    width: 1,
    height: 1,
    sha256: "a".repeat(64),
    url: null,
  });
  remote.pack.revision++;
  remote.pack.itemCount = remote.items.length;
  remote.pack.byteSize += 68;
  return Promise.resolve(clone());
}
function button(name: string, scope = view!) {
  const target = scope.findAll("button").find((entry) => entry.text() === name);
  if (!target) throw new Error(`Button not found: ${name}`);
  return target;
}
async function open() {
  view = mount(StickerPackManager, {
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            '<section class="test-dialog"><h2>{{title}}</h2><button aria-label="close" @click="$emit(\'close\')">关闭</button><slot/><slot name="footer"/></section>',
        },
      },
    },
  });
  expect(api.list).not.toHaveBeenCalled();
  (view.get("details").element as HTMLDetailsElement).open = true;
  await view.get("details").trigger("toggle");
  await flushPromises();
  return view;
}
async function manage() {
  await open();
  await button("管理表情包").trigger("click");
  await flushPromises();
}
async function files(names = ["开心.png", "再见.gif"]) {
  const input = view!.get<HTMLInputElement>("#sticker-pack-files");
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: names.map(
      (name) =>
        new File(["image"], name, {
          type: name.endsWith("gif") ? "image/gif" : "image/png",
        }),
    ),
  });
  await input.trigger("change");
}
beforeEach(() => {
  vi.resetAllMocks();
  remote = initial();
  api.list.mockImplementation(async () => ({
    items: [clone().pack],
    total: 1,
    page: 0,
    size: 24,
  }));
  api.get.mockImplementation(async () => clone());
  api.create.mockImplementation(async () => clone());
  api.update.mockImplementation(async (_id, input) => {
    remote.pack = {
      ...remote.pack,
      ...input,
      revision: remote.pack.revision + 1,
    };
    return clone();
  });
  api.upload.mockImplementation(uploaded);
  prepare.mockResolvedValue(png);
  api.content.mockResolvedValue({ dataUrl: png });
  api.publish.mockImplementation(async () => {
    remote.pack.status = "published";
    remote.pack.revision++;
    return clone();
  });
  api.withdraw.mockImplementation(async () => {
    remote.pack.status = "withdrawn";
    remote.pack.revision++;
    return clone();
  });
});
afterEach(() => {
  view?.unmount();
  view = undefined;
});

describe("后台表情包整包管理", () => {
  it("磁盘基础包可查看和预览，不提供编辑上传下架或删除操作", async () => {
    remote.pack = {
      ...remote.pack,
      source: "builtin",
      status: "published",
      itemCount: 1,
    };
    remote.items = [
      {
        id: "builtin-wave",
        name: "挥手",
        tags: [],
        mimeType: "image/png",
        byteSize: 68,
        width: 1,
        height: 1,
        sha256: "a".repeat(64),
        url: "/media-packs/sticker-packs/builtin/items/wave.png",
      },
    ];
    await open();
    expect(view!.text()).toContain("内置");
    expect(view!.text()).not.toContain("下架表情包");
    await button("查看表情包").trigger("click");
    await flushPromises();
    expect(
      view!.get<HTMLInputElement>("#sticker-pack-name").element.disabled,
    ).toBe(true);
    expect(view!.find("#sticker-pack-files").exists()).toBe(false);
    expect(view!.text()).not.toContain("下架整个表情包");
    expect(view!.text()).not.toContain("移除图片");
    await button("预览图片").trigger("click");
    await flushPromises();
    expect(api.content).toHaveBeenCalledWith(
      id,
      "builtin-wave",
      expect.any(AbortSignal),
    );
    expect(api.update).not.toHaveBeenCalled();
    expect(api.withdraw).not.toHaveBeenCalled();
  });
  it("首次展开才读取，创建只保存草稿，再一次选择多图逐张压缩上传", async () => {
    await open();
    await button("创建表情包").trigger("click");
    await view!.get("#sticker-pack-name").setValue("新包");
    await view!.get("#sticker-pack-description").setValue("中文说明");
    await view!.get("#sticker-pack-metadata").trigger("submit");
    await flushPromises();
    expect(api.create).toHaveBeenCalledWith(
      { name: "新包", description: "中文说明" },
      expect.any(AbortSignal),
    );
    await files();
    expect(api.upload).not.toHaveBeenCalled();
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenCalledWith(expect.any(File), {
      maxLength: 690_000,
      inputTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    });
    expect(api.upload).toHaveBeenNthCalledWith(
      1,
      id,
      expect.objectContaining({
        revision: 1,
        name: "开心",
        tags: [],
        dataUrl: png,
      }),
      expect.any(AbortSignal),
    );
    expect(api.upload).toHaveBeenNthCalledWith(
      2,
      id,
      expect.objectContaining({ revision: 2, name: "再见" }),
      expect.any(AbortSignal),
    );
    expect(api.publish).not.toHaveBeenCalled();
    expect(view!.text()).toContain("本次上传 2 / 2");
  });

  it("部分失败保留已保存项和编码草稿，重试只发送失败项且使用同一clientId", async () => {
    api.upload
      .mockImplementationOnce(uploaded)
      .mockRejectedValueOnce(new Error("网络中断"));
    await manage();
    await files(["第一张.png", "第二张.png", "第三张.png"]);
    await view!
      .findAll('[aria-label="待上传图片标签"]')[0]!
      .setValue("中文, 日常");
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(api.upload).toHaveBeenCalledTimes(3);
    expect(view!.text()).toContain("网络中断");
    expect(view!.text()).toContain("本次上传 2 / 3");
    const failed = api.upload.mock.calls[1]![1] as AdminStickerUpload;
    expect(button("发布整个表情包").attributes("disabled")).toBeDefined();
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(api.upload).toHaveBeenCalledTimes(4);
    expect(api.upload.mock.calls[3]![1]).toMatchObject({
      clientId: failed.clientId,
      name: "第二张",
      dataUrl: png,
      revision: 3,
    });
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(view!.text()).toContain("本次上传 3 / 3");
  });

  it("关闭时中断待处理批次，迟到的压缩结果不能上传或污染新草稿", async () => {
    let finish!: (value: string) => void;
    prepare.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    await manage();
    await files();
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    await view!.get('[aria-label="close"]').trigger("click");
    await button("创建表情包").trigger("click");
    await view!.get("#sticker-pack-name").setValue("新草稿");
    finish(png);
    await flushPromises();
    expect(api.upload).not.toHaveBeenCalled();
    expect(
      view!.get<HTMLInputElement>("#sticker-pack-name").element.value,
    ).toBe("新草稿");
  });

  it("关闭读取中的现有包可以立即创建新草稿，旧读取结果不回填", async () => {
    let finish!: (value: AdminStickerPackDetail) => void;
    api.get.mockReturnValueOnce(
      new Promise<AdminStickerPackDetail>((resolve) => {
        finish = resolve;
      }),
    );
    await open();
    await button("管理表情包").trigger("click");
    await view!.get('[aria-label="close"]').trigger("click");
    await button("创建表情包").trigger("click");
    await view!.get("#sticker-pack-name").setValue("新草稿");
    finish(clone());
    await flushPromises();
    expect(
      view!.get<HTMLInputElement>("#sticker-pack-name").element.value,
    ).toBe("新草稿");
    expect(view!.find("#sticker-pack-files").exists()).toBe(false);
  });

  it("现有包读取失败不会误创建副本，显式重载后恢复管理", async () => {
    api.get.mockRejectedValueOnce(new Error("读取失败"));
    await manage();
    expect(view!.text()).toContain("读取失败");
    expect(
      view!
        .findAll("button")
        .some((entry) => entry.text() === "创建草稿并添加图片"),
    ).toBe(false);
    await button("重新加载当前包（重置名称修改）").trigger("click");
    await flushPromises();
    expect(view!.find("#sticker-pack-files").exists()).toBe(true);
    expect(api.create).not.toHaveBeenCalled();
  });

  it("发布下架删除均先确认版本；已发布不可改图，恶意预览不会渲染", async () => {
    await uploaded(id, {
      clientId: "fixture",
      name: "一张",
      tags: [],
      revision: 1,
      dataUrl: png,
    });
    await manage();
    await button("发布整个表情包").trigger("click");
    expect(api.publish).not.toHaveBeenCalled();
    await button("确认发布表情包").trigger("click");
    await flushPromises();
    expect(api.publish).toHaveBeenCalledWith(id, 2, expect.any(AbortSignal));
    expect(view!.find("#sticker-pack-files").exists()).toBe(false);
    api.content.mockResolvedValueOnce({
      dataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
    });
    await button("预览图片").trigger("click");
    await flushPromises();
    expect(view!.text()).toContain("图片格式无效");
    expect(view!.find(".sticker-upload-row img").exists()).toBe(false);
    await button("下架整个表情包").trigger("click");
    await button("确认下架表情包").trigger("click");
    await flushPromises();
    expect(api.withdraw).toHaveBeenCalledWith(id, 3, expect.any(AbortSignal));
    expect(view!.find("#sticker-pack-files").exists()).toBe(true);
    await view!.get('[aria-label="close"]').trigger("click");
    await button("删除表情包").trigger("click");
    await button("确认删除表情包").trigger("click");
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith(id, 4, expect.any(AbortSignal));
  });

  it("上传冲突停止批次且不能重复提交，显式刷新后用新版本重试", async () => {
    api.upload.mockRejectedValueOnce(
      new AdminApiError("其他管理员修改", "STICKER_CONFLICT", 409),
    );
    await manage();
    await files();
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(api.upload).toHaveBeenCalledOnce();
    expect(
      button("继续上传 / 重试失败项").attributes("disabled"),
    ).toBeDefined();
    remote.pack.revision = 5;
    await button("重新加载当前包（重置名称修改）").trigger("click");
    await flushPromises();
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(api.upload.mock.calls[1]![1]).toMatchObject({ revision: 5 });
    expect(view!.text()).toContain("本次上传 2 / 2");
  });

  it("200张上限不静默丢文件，服务器包信息变化不会被后台重试隐式覆盖", async () => {
    await manage();
    await files(Array.from({ length: 201 }, (_, n) => `${n}.png`));
    expect(view!.text()).toContain("最多200张");
    expect(view!.find(".sticker-pack-upload").exists()).toBe(false);
    await files(["单张.png"]);
    remote.pack.name = "另一位管理员的新名";
    await button("继续上传 / 重试失败项").trigger("click");
    await flushPromises();
    expect(api.upload).not.toHaveBeenCalled();
    expect(view!.text()).toContain("包信息已被其他管理员修改");
    expect(
      view!.get<HTMLInputElement>("#sticker-pack-name").element.value,
    ).toBe("我的表情包");
  });
});
