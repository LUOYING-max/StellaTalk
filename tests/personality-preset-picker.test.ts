import { afterEach, describe, expect, it } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import PersonalityPresetPicker from "../src/components/PersonalityPresetPicker.vue";
import { personalities } from "../src/data/personalities";

let view: VueWrapper | undefined;
afterEach(() => view?.unmount());
async function open(modelValue = "custom") {
  view = mount(PersonalityPresetPicker, {
    props: { modelValue },
    global: { stubs: { teleport: true } },
  });
  await view.get('[aria-label="选择基础性格"]').trigger("click");
  return view;
}
async function female(wrapper: VueWrapper) {
  await wrapper
    .findAll(".personality-audiences button")
    .find((button) => button.text().startsWith("女频"))!
    .trigger("click");
}

describe("基础性格弹窗", () => {
  it("折叠入口只显示当前性格，打开后按男频7个、女频15个分类", async () => {
    view = mount(PersonalityPresetPicker, {
      props: { modelValue: "xixi" },
      global: { stubs: { teleport: true } },
    });
    expect(view.text()).toContain("汐汐");
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    await view.get('[aria-label="选择基础性格"]').trigger("click");
    expect(view.findAll(".personality-choice")).toHaveLength(7);
    expect(
      view.get<HTMLInputElement>('[aria-label="汐汐"]').element.checked,
    ).toBe(true);
    await female(view);
    expect(view.findAll(".personality-choice")).toHaveLength(15);
    expect(view.text()).toContain("女频 · 15 个角色");
  });

  it("移除搜索栏，保留男女频和题材筛选且不修改现有内容", async () => {
    const wrapper = await open();
    expect(wrapper.find('input[type="search"]').exists()).toBe(false);
    await female(wrapper);
    await wrapper
      .findAll(".personality-categories button")
      .find((button) => button.text() === "校园青春")!
      .trigger("click");
    expect(wrapper.findAll(".personality-choice")).toHaveLength(1);
    expect(wrapper.get(".personality-choice").text()).toContain("闻野");
    await wrapper
      .findAll(".personality-categories button")
      .find((button) => button.text() === "全部")!
      .trigger("click");
    expect(wrapper.findAll(".personality-choice")).toHaveLength(15);
    expect(wrapper.emitted("apply")).toBeUndefined();
  });

  it("选择和预览只改临时状态，取消后重新打开恢复当前性格", async () => {
    const wrapper = await open("xixi");
    await female(wrapper);
    await wrapper.get('[aria-label="谢观澜"]').setValue();
    await wrapper.get(".personality-preview summary").trigger("click");
    expect(wrapper.get(".personality-preview p").text()).toBe(
      personalities
        .find((preset) => preset.id === "xie-guanlan")!
        .systemPrompt.trim(),
    );
    expect(wrapper.emitted("apply")).toBeUndefined();
    await wrapper
      .findAll(".dialog-footer button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    await wrapper.get('[aria-label="选择基础性格"]').trigger("click");
    expect(
      wrapper.get<HTMLInputElement>('[aria-label="汐汐"]').element.checked,
    ).toBe(true);
    expect(wrapper.get(".btn.primary").text()).toBe("应用汐汐");
  });

  it("应用只提交选定ID，当前女频角色重开仍在对应分类", async () => {
    const wrapper = await open("qin-ye");
    expect(wrapper.findAll(".personality-choice")).toHaveLength(15);
    expect(
      wrapper.get<HTMLInputElement>('[aria-label="秦野"]').element.checked,
    ).toBe(true);
    await wrapper.get('[aria-label="陆执"]').setValue();
    await wrapper.get(".btn.primary").trigger("click");
    expect(wrapper.emitted("apply")).toEqual([["lu-zhi"]]);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  });

  it("自定义和空白需明确应用，关闭不会发送选择", async () => {
    const wrapper = await open("xixi");
    await wrapper.get('[aria-label="空白"]').setValue();
    expect(wrapper.emitted("apply")).toBeUndefined();
    await wrapper.get('[aria-label="关闭弹窗"]').trigger("click");
    await wrapper.get('[aria-label="选择基础性格"]').trigger("click");
    await wrapper.get('[aria-label="自定义"]').setValue();
    await wrapper.get(".btn.primary").trigger("click");
    expect(wrapper.emitted("apply")).toEqual([["custom"]]);
    await wrapper.get('[aria-label="选择基础性格"]').trigger("click");
    await wrapper.get('[aria-label="空白"]').setValue();
    await wrapper.get(".btn.primary").trigger("click");
    expect(wrapper.emitted("apply")).toEqual([["custom"], ["blank"]]);
  });

  it("导入等外部操作开始或当前正文变化会关闭弹窗，避免旧选择覆盖新正文", async () => {
    const wrapper = await open();
    await wrapper.get('[aria-label="幽幽"]').setValue();
    await wrapper.setProps({ disabled: true });
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    await wrapper.get('[aria-label="选择基础性格"]').trigger("click");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    await wrapper.setProps({ disabled: false });
    await wrapper.get('[aria-label="选择基础性格"]').trigger("click");
    await wrapper.setProps({ modelValue: "blank" });
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(wrapper.emitted("apply")).toBeUndefined();
  });
});
