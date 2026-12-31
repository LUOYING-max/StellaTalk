import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPetManager from "../src/admin/components/AdminPetManager.vue";
import { AdminApiError } from "../src/admin/http";
import type { AdminPet } from "../src/admin/types";
import { preparePetAtlas } from "../src/core/pet/atlas";
import ConversationPet from "../src/components/ConversationPet.vue";

const api = vi.hoisted(() => ({
  pets: vi.fn(),
  createPet: vi.fn(),
  updatePet: vi.fn(),
  petContent: vi.fn(),
  publishPet: vi.fn(),
  withdrawPet: vi.fn(),
  deletePet: vi.fn(),
}));
const prepare = vi.hoisted(() => vi.fn());
vi.mock("../src/admin/api", () => ({ adminApi: api }));
vi.mock("../src/core/pet/atlas", () => ({ preparePetAtlas: vi.fn() }));
vi.mock("../src/core/media/cover", async (original) => ({
  ...(await original<typeof import("../src/core/media/cover")>()),
  prepareCover: prepare,
}));
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const item: AdminPet = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "透明小猫",
  status: "draft",
  revision: 3,
  mimeType: "image/png",
  byteSize: 68,
  width: 1,
  height: 1,
  sha256: "a".repeat(64),
  createdAt: "2026-11-19T00:00:00Z",
  updatedAt: "2026-11-19T00:00:00Z",
  imageUrl: null,
};
let view: VueWrapper;
function button(text: string) {
  const found = view.findAll("button").find((entry) => entry.text() === text);
  if (!found) throw new Error(text);
  return found;
}
async function opened() {
  view = mount(AdminPetManager, {
    global: {
      stubs: {
        ConversationPet: true,
        ContentCreationGuide: true,
        AdminDialog: {
          props: ["title", "busy"],
          emits: ["close"],
          template:
            '<section class="test-dialog"><h2>{{title}}</h2><button aria-label="close" @click="$emit(\'close\')">关闭</button><slot/><slot name="footer"/></section>',
        },
      },
    },
  });
  expect(api.pets).not.toHaveBeenCalled();
  (view.get("details").element as HTMLDetailsElement).open = true;
  await view.get("details").trigger("toggle");
  await flushPromises();
  return view;
}
async function upload() {
  const input = view.get<HTMLInputElement>("#admin-pet-file");
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [new File(["pixel"], "猫咪.png", { type: "image/png" })],
  });
  await input.trigger("change");
  await flushPromises();
}
beforeEach(() => {
  vi.resetAllMocks();
  api.pets.mockResolvedValue({ items: [item], total: 1, page: 0, size: 24 });
  api.petContent.mockResolvedValue({ dataUrl: png });
  prepare.mockResolvedValue(png);
  vi.mocked(preparePetAtlas).mockResolvedValue(png);
  api.createPet.mockResolvedValue(item);
  api.updatePet.mockResolvedValue(item);
});
afterEach(() => {
  view?.unmount();
});
describe("管理员宠物目录", () => {
  it("首次展开才加载，新增压缩成静态图片并只保存草稿", async () => {
    await opened();
    expect(api.pets).toHaveBeenCalledOnce();
    await button("添加宠物").trigger("click");
    await upload();
    await view.get("#admin-pet-editor").trigger("submit");
    await flushPromises();
    expect(prepare).toHaveBeenCalledWith(expect.any(File), {
      inputTypes: ["image/png", "image/jpeg", "image/webp"],
    });
    expect(api.createPet).toHaveBeenCalledWith(
      { name: "猫咪", dataUrl: png, layout: "single" },
      expect.any(AbortSignal),
    );
    expect(api.publishPet).not.toHaveBeenCalled();
  });
  it("八帧图集使用专用校验，预览和保存保留atlas布局", async () => {
    await opened();
    await button("添加宠物").trigger("click");
    await view.get("#admin-pet-layout").setValue("atlas");
    await upload();
    expect(preparePetAtlas).toHaveBeenCalledWith(expect.any(File));
    expect(prepare).not.toHaveBeenCalled();
    expect(
      view.findComponent(ConversationPet).props("customPet"),
    ).toMatchObject({ layout: "atlas", image: png });
    await view.get("#admin-pet-editor").trigger("submit");
    await flushPromises();
    expect(api.createPet).toHaveBeenCalledWith(
      { name: "猫咪", dataUrl: png, layout: "atlas" },
      expect.any(AbortSignal),
    );
  });
  it("内置宠物使用原图集预览，支持改名且不提供下架和删除", async () => {
    api.pets.mockResolvedValue({
      items: [
        {
          ...item,
          id: "character-dusk-star",
          source: "builtin",
          layout: "atlas",
          status: "published",
          revision: 0,
        },
      ],
      total: 1,
      page: 0,
      size: 24,
    });
    await opened();
    expect(view.text()).toContain("内置");
    expect(view.text()).not.toContain("下架宠物");
    expect(view.text()).not.toContain("删除宠物");
    await button("修改名字").trigger("click");
    await flushPromises();
    expect(api.petContent).not.toHaveBeenCalled();
    expect(view.findComponent(ConversationPet).props("petId")).toBe(
      "character-dusk-star",
    );
    expect(view.find("#admin-pet-file").exists()).toBe(false);
    await view.get("#admin-pet-name").setValue("新暮星");
    await view.get("#admin-pet-editor").trigger("submit");
    await flushPromises();
    expect(api.updatePet).toHaveBeenCalledWith(
      "character-dusk-star",
      { name: "新暮星", revision: 0 },
      expect.any(AbortSignal),
    );
  });
  it("编辑保留图片，仅提交名称和当前修订号", async () => {
    await opened();
    await button("编辑宠物").trigger("click");
    await flushPromises();
    await view.get("#admin-pet-name").setValue("新名称");
    await view.get("#admin-pet-editor").trigger("submit");
    await flushPromises();
    expect(api.updatePet).toHaveBeenCalledWith(
      item.id,
      { name: "新名称", revision: 3 },
      expect.any(AbortSignal),
    );
  });
  it("发布删除均确认当前修订号，已发布可改名或下架", async () => {
    await opened();
    await button("发布宠物").trigger("click");
    expect(api.publishPet).not.toHaveBeenCalled();
    await button("确认发布宠物").trigger("click");
    await flushPromises();
    expect(api.publishPet).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
    await button("删除宠物").trigger("click");
    await button("确认删除宠物").trigger("click");
    await flushPromises();
    expect(api.deletePet).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
    api.pets.mockResolvedValue({
      items: [{ ...item, status: "published" }],
      total: 1,
      page: 0,
      size: 24,
    });
    await button("刷新宠物").trigger("click");
    await flushPromises();
    expect(view.text()).not.toContain("编辑宠物");
    expect(view.text()).toContain("修改名字");
    await button("下架宠物").trigger("click");
    expect(view.text()).toContain("已有聊天保存的图片继续保留");
    await button("确认下架宠物").trigger("click");
    await flushPromises();
    expect(api.withdrawPet).toHaveBeenCalledWith(
      item.id,
      3,
      expect.any(AbortSignal),
    );
  });
  it("已发布宠物直接修改名字，禁止替换图片且不提交发布操作", async () => {
    api.pets.mockResolvedValue({
      items: [{ ...item, status: "published" }],
      total: 1,
      page: 0,
      size: 24,
    });
    await opened();
    await button("修改名字").trigger("click");
    await flushPromises();
    expect(view.find("#admin-pet-file").exists()).toBe(false);
    await view.get("#admin-pet-name").setValue("新的宠物名字");
    await button("保存宠物名字").trigger("click");
    await view.get("#admin-pet-editor").trigger("submit");
    await flushPromises();
    expect(api.updatePet).toHaveBeenCalledWith(
      item.id,
      { name: "新的宠物名字", revision: 3 },
      expect.any(AbortSignal),
    );
    expect(api.publishPet).not.toHaveBeenCalled();
    expect(api.withdrawPet).not.toHaveBeenCalled();
    expect(view.text()).toContain("已发布状态保持不变");
  });
  it("冲突禁止重复提交，显式刷新后才继续", async () => {
    api.publishPet.mockRejectedValueOnce(
      new AdminApiError("冲突", "MEDIA_CONFLICT", 409),
    );
    await opened();
    await button("发布宠物").trigger("click");
    await button("确认发布宠物").trigger("click");
    await flushPromises();
    expect(view.text()).toContain("其他管理员修改");
    expect(button("确认发布宠物").attributes("disabled")).toBeDefined();
    await button("关闭并刷新宠物").trigger("click");
    await flushPromises();
    expect(api.pets).toHaveBeenCalledTimes(2);
  });
  it("取消上传后过期图片不能回填新草稿", async () => {
    let resolve!: (value: string) => void;
    prepare.mockReturnValueOnce(
      new Promise<string>((done) => {
        resolve = done;
      }),
    );
    await opened();
    await button("添加宠物").trigger("click");
    const input = view.get<HTMLInputElement>("#admin-pet-file");
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["x"], "猫.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await button("取消").trigger("click");
    resolve(png);
    await flushPromises();
    await button("添加宠物").trigger("click");
    expect(view.find(".pet-preview img").exists()).toBe(false);
    expect(view.get<HTMLInputElement>("#admin-pet-name").element.value).toBe(
      "",
    );
  });
});
