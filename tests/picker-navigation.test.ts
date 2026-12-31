import { afterEach, describe, expect, it } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import PersonalityPresetPicker from "../src/components/PersonalityPresetPicker.vue";
import OcTagLibrary from "../src/components/OcTagLibrary.vue";
import { OC_TAGS } from "../src/data/oc-tags";

let view: VueWrapper | undefined;
afterEach(() => view?.unmount());
const tag = (name: string) => OC_TAGS.find((item) => item.name === name)!;

describe("手机选择器导航", () => {
  it("基础性格筛选回到列表顶部，并保留筛选外的临时选择直到应用", async () => {
    view = mount(PersonalityPresetPicker, {
      props: { modelValue: "custom" },
      global: { stubs: { teleport: true } },
    });
    await view.get('[aria-label="选择基础性格"]').trigger("click");
    await view.get('input[aria-label="汐汐"]').setValue();
    const scroll = () =>
      view!.get<HTMLElement>(".personality-picker-scroll").element;
    scroll().scrollTop = 180;
    await view
      .findAll(".personality-audiences button")
      .find((button) => button.text().startsWith("女频"))!
      .trigger("click");
    expect(scroll().scrollTop).toBe(0);
    expect(view.find('input[aria-label="汐汐"]').exists()).toBe(false);
    expect(view.get(".personality-preview strong").text()).toBe("汐汐");
    expect(view.get(".btn.primary").text()).toBe("应用汐汐");
    scroll().scrollTop = 120;
    await view
      .findAll(".personality-categories button")
      .find((button) => button.text() === "校园青春")!
      .trigger("click");
    expect(scroll().scrollTop).toBe(0);
    expect(view.emitted("apply")).toBeUndefined();
    await view.get(".btn.primary").trigger("click");
    expect(view.emitted("apply")).toEqual([["xixi"]]);
  });

  it("幻想标签按已有分支分组，跨分类多选不会丢失且应用仍只发送ID", async () => {
    view = mount(OcTagLibrary, {
      props: { modelValue: [] },
      global: { stubs: { teleport: true } },
    });
    await view.get('[aria-label="选择 OC 标签"]').trigger("click");
    await view.get('input[aria-label="三无"]').setValue(true);
    const scroll = view.get<HTMLElement>(".oc-picker-scroll").element;
    scroll.scrollTop = 240;
    await view
      .findAll(".oc-categories button")
      .find((button) => button.text() === "幻想种族")!
      .trigger("click");
    expect(scroll.scrollTop).toBe(0);
    const groups = view.findAll(".oc-option-group");
    expect(groups.length).toBeGreaterThan(1);
    const demiHumans = groups.find((group) =>
      group.get(".oc-group-heading").text().startsWith("亚人娘"),
    )!;
    expect(demiHumans.find('input[aria-label="猫娘"]').exists()).toBe(true);
    expect(
      groups.some((group) =>
        group.get(".oc-group-heading").text().startsWith("精灵分支"),
      ),
    ).toBe(true);
    await demiHumans.get('input[aria-label="猫娘"]').setValue(true);
    await view.get(".oc-results-heading button").trigger("click");
    expect(view.findAll(".oc-tag-choice")).toHaveLength(2);
    expect(
      view.findAll(".oc-group-heading").map((item) => item.text()),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("性格标签"),
        expect.stringContaining("幻想种族 · 亚人娘"),
      ]),
    );
    await view.get(".btn.primary").trigger("click");
    expect(view.emitted("update:modelValue")).toEqual([
      [[tag("三无").id, tag("猫娘").id]],
    ]);
  });

  it("搜索跨分类显示分组并复位滚动，清空仅改草稿，取消可完整恢复", async () => {
    const ids = [tag("三无").id, tag("猫娘").id];
    view = mount(OcTagLibrary, {
      props: { modelValue: ids },
      global: { stubs: { teleport: true } },
    });
    await view.get('[aria-label="选择 OC 标签"]').trigger("click");
    const scroll = view.get<HTMLElement>(".oc-picker-scroll").element;
    scroll.scrollTop = 160;
    await view.get('[aria-label="搜索 OC 标签"]').setValue("猫");
    expect(scroll.scrollTop).toBe(0);
    expect(view.findAll(".oc-group-heading").length).toBeGreaterThan(1);
    expect(view.get(".oc-results-heading").text()).toContain(
      "全部分类搜索结果",
    );
    await view.get('[aria-label="清空标签"]').trigger("click");
    expect(view.get(".btn.primary").text()).toBe("应用 0 个标签");
    expect(view.emitted("update:modelValue")).toBeUndefined();
    await view
      .findAll(".dialog-footer button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await view.get('[aria-label="选择 OC 标签"]').trigger("click");
    await view.get(".oc-results-heading button").trigger("click");
    expect(view.findAll(".oc-tag-choice")).toHaveLength(2);
    for (const input of view.findAll<HTMLInputElement>(
      'input[type="checkbox"]',
    ))
      expect(input.element.checked).toBe(true);
  });
});
