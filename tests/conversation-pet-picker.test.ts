import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ConversationPetPicker from "../src/components/ConversationPetPicker.vue";
import * as shared from "../src/core/pet/shared-catalog";
import * as custom from "../src/core/pet/custom";
import { CONVERSATION_PETS } from "../src/core/pet/catalog";

const png = "data:image/png;base64,iVBORw0KGgo=";
const publicPet = {
  id: "cat",
  name: "公共小猫",
  imageUrl: "/media-packs/pets/cat/image?v=abcdef12",
  width: 64,
  height: 64,
  updatedAt: "2026-11-19T00:00:00Z",
};
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.spyOn(shared, "loadSharedPetCatalog").mockResolvedValue([publicPet]);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
async function show() {
  wrapper = mount(ConversationPetPicker, {
    attachTo: document.body,
    global: { stubs: { teleport: true } },
  });
  await flushPromises();
  return wrapper;
}
describe("宠物选择器", () => {
  it("男女分类可搜索，十一位男性按动作图集预览且切换动物不受性别残留影响", async () => {
    const view = await show();
    const genderButton = (label: string) =>
      view
        .findAll(".pet-genders button")
        .find((button) => button.text() === label)!;
    await genderButton("男性角色").trigger("click");
    expect(view.findAll(".pet-option")).toHaveLength(11);
    expect(view.findAll(".pet-preview.is-atlas")).toHaveLength(11);
    await view.get('input[type="search"]').setValue("谢观澜");
    expect(view.findAll(".pet-option")).toHaveLength(1);
    await view.get('[aria-label="选择谢观澜"]').trigger("click");
    expect(view.emitted("select")).toEqual([["character-xieguanlan"]]);
    await view.get('input[type="search"]').setValue("");
    await genderButton("女性角色").trigger("click");
    expect(view.findAll(".pet-option")).toHaveLength(
      CONVERSATION_PETS.filter((pet) => pet.gender === "female").length,
    );
    expect(view.find('[aria-label="选择谢观澜"]').exists()).toBe(false);
    expect(view.find('[aria-label="选择Pusheen"]').exists()).toBe(false);
  });
  it("公共分类可搜索，并将下载后的完整快照交给保存层", async () => {
    const snapshot = {
      name: publicPet.name,
      image: png,
      source: "shared" as const,
      catalogId: publicPet.id,
      layout: "single" as const,
    };
    const save = vi
      .spyOn(shared, "snapshotSharedPet")
      .mockResolvedValue(snapshot);
    const view = await show();
    const category = view
      .findAll(".pet-categories button")
      .find((button) => button.text() === "公共")!;
    await category.trigger("click");
    expect(view.findAll(".pet-option")).toHaveLength(1);
    await view.get('input[type="search"]').setValue("不存在");
    expect(view.findAll(".pet-option")).toHaveLength(0);
    await view.get('input[type="search"]').setValue("小猫");
    await view.get('[aria-label="选择公共宠物公共小猫"]').trigger("click");
    await flushPromises();
    expect(save).toHaveBeenCalledWith(publicPet, expect.any(AbortSignal));
    expect(view.emitted("custom")).toEqual([[snapshot]]);
  });
  it("下载失败可重试，关闭和卸载中断请求且过期结果不触发保存", async () => {
    const save = vi
      .spyOn(shared, "snapshotSharedPet")
      .mockRejectedValueOnce(new Error("图片暂不可用"));
    const view = await show();
    const button = view.get('[aria-label="选择公共宠物公共小猫"]');
    await button.trigger("click");
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toBe("图片暂不可用");
    let finish!: (value: custom.CustomConversationPet) => void;
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await view.get('[aria-label="选择公共宠物公共小猫"]').trigger("click");
    expect(save).toHaveBeenCalledTimes(2);
    expect(
      view.get('[aria-label="选择公共宠物公共小猫"]').attributes("disabled"),
    ).toBeDefined();
    const signal = save.mock.calls[1]![1]!;
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    expect(signal.aborted).toBe(true);
    view.unmount();
    wrapper = undefined;
    finish({ name: "已取消", image: png });
    await flushPromises();
    expect(view.emitted("custom")).toBeUndefined();
  });
  it("自定义仅在显式确认后提交，输入与取消不会保存", async () => {
    vi.spyOn(custom, "preparePetImage").mockResolvedValue(png);
    const view = await show();
    await view
      .findAll(".pet-categories button")
      .find((button) => button.text() === "自定义")!
      .trigger("click");
    const guide = view.get('[aria-label="自定义宠物使用说明"]');
    expect(guide.findAll("li")).toHaveLength(3);
    expect(guide.text()).toContain("透明背景 PNG");
    expect(guide.text()).toContain("单张最大 10 MB");
    expect(guide.text()).toContain("GIF 会保存为静态图");
    expect(guide.text()).toContain("可拖动位置、点击互动");
    const input = view.get<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["fixture"], "我的猫.png", { type: "image/png" })],
    });
    await input.trigger("change");
    await flushPromises();
    expect(view.get('input[maxlength="60"]').element).toHaveProperty(
      "value",
      "我的猫",
    );
    expect(view.emitted("custom")).toBeUndefined();
    await view.get('input[maxlength="60"]').setValue("  小云  ");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(view.emitted("custom")).toEqual([
      [{ name: "小云", image: png, source: "custom", layout: "single" }],
    ]);
  });
});
