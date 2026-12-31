import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CatalogView from "../src/admin/views/CatalogView.vue";
import { AdminApiError } from "../src/admin/http";
import { personalities } from "../src/data/personalities";
import type { CatalogItem } from "../src/admin/catalog-api";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  action: vi.fn(),
}));
vi.mock("../src/admin/catalog-api", () => ({ catalogApi: api }));
const builtin: CatalogItem = {
  id: "youyou",
  kind: "personalities",
  name: "幽幽",
  status: "published",
  revision: 0,
  builtin: true,
  available: true,
  payload: personalities[0]!,
  updatedAt: null,
};
let view: VueWrapper | undefined;
const button = (text: string) =>
  view!.findAll("button").find((item) => item.text() === text)!;
async function open() {
  view = mount(CatalogView, {
    global: {
      stubs: {
        AdminDialog: {
          props: ["title", "busy"],
          template:
            '<section role="dialog"><h2>{{title}}</h2><slot/><slot name="footer"/></section>',
        },
      },
    },
  });
  await flushPromises();
  return view;
}
beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([builtin]);
  api.save.mockResolvedValue({ ...builtin, revision: 1, status: "draft" });
  api.action.mockResolvedValue({ ...builtin, revision: 1 });
});
afterEach(() => view?.unmount());
describe("后台性格主题管理", () => {
  it("后台仍提供管理员动效制作说明入口", async () => {
    await open();
    const guide = view!.get(".content-creation-guide .admin-button");
    expect(guide.text()).toContain("动效制作说明");
  });

  it("显示内置性格并带原文编辑，保存草稿保留修订号且不自动发布", async () => {
    await open();
    await button("编辑性格").trigger("click");
    expect(
      view!.get<HTMLTextAreaElement>("#catalog-prompt").element.value,
    ).toBe(personalities[0]!.systemPrompt);
    await view!.get("#catalog-personality-name").setValue("修改名称");
    await view!.get("#catalog-editor").trigger("submit");
    await flushPromises();
    expect(api.save).toHaveBeenCalledWith(
      "personalities",
      expect.objectContaining({
        id: "youyou",
        name: "修改名称",
        systemPrompt: personalities[0]!.systemPrompt,
      }),
      expect.objectContaining({ revision: 0 }),
      expect.any(AbortSignal),
    );
    expect(api.action).not.toHaveBeenCalled();
    expect(view!.text()).toContain("草稿已保存");
  });
  it("新增性格校验正文，默认补充简介再保存", async () => {
    await open();
    await button("新增性格").trigger("click");
    await view!.get("#catalog-editor").trigger("submit");
    expect(api.save).not.toHaveBeenCalled();
    await view!.get("#catalog-personality-name").setValue("新角色");
    await view!.get("#catalog-tagline").setValue("喜欢读书");
    await view!.get("#catalog-prompt").setValue("这是新角色的原始设定。");
    await view!.get("#catalog-editor").trigger("submit");
    await flushPromises();
    expect(api.save).toHaveBeenCalledWith(
      "personalities",
      expect.objectContaining({
        name: "新角色",
        description: "新角色：喜欢读书",
        systemPrompt: "这是新角色的原始设定。",
      }),
      undefined,
      expect.any(AbortSignal),
    );
  });
  it("冲突不会覆盖别人修改，需关闭刷新再操作", async () => {
    api.save.mockRejectedValue(
      new AdminApiError("内容已更新，请刷新。", "CATALOG_CONFLICT", 409),
    );
    await open();
    await button("编辑性格").trigger("click");
    await view!.get("#catalog-editor").trigger("submit");
    await flushPromises();
    expect(button("保存草稿").attributes("disabled")).toBeDefined();
    await button("关闭并刷新内容").trigger("click");
    await flushPromises();
    expect(view!.find('[role="dialog"]').exists()).toBe(false);
    expect(api.list).toHaveBeenCalledTimes(2);
  });
  it("新主题只管理公共自建主题，不暴露四个内置主题", async () => {
    await open();
    api.list.mockResolvedValue([]);
    await button("公共主题").trigger("click");
    await flushPromises();
    expect(view!.findAll(".catalog-item")).toHaveLength(0);
    await button("新增主题").trigger("click");
    await view!.get("#catalog-theme-name").setValue("管理员青色");
    await view!.get("#catalog-editor").trigger("submit");
    await flushPromises();
    expect(api.save).toHaveBeenCalledWith(
      "themes",
      expect.objectContaining({
        name: "管理员青色",
        schemaVersion: 1,
        mode: "light",
      }),
      undefined,
      expect.any(AbortSignal),
    );
  });
  it("发布和下架均需明确确认并携带当前修订号", async () => {
    await open();
    await button("下架").trigger("click");
    expect(api.action).not.toHaveBeenCalled();
    await button("确认下架").trigger("click");
    await flushPromises();
    expect(api.action).toHaveBeenCalledWith(
      expect.objectContaining({ id: "youyou", revision: 0 }),
      "withdraw",
      expect.any(AbortSignal),
    );
  });
});
