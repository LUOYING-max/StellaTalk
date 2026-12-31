import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import AmbientBackdrop from "../src/components/AmbientBackdrop.vue";

let wrapper: VueWrapper | undefined;

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});

describe("主题背景动效", () => {
  it("主题装饰不接受交互，流星开关不影响其他主题装饰", async () => {
    wrapper = mount(AmbientBackdrop, { props: { meteors: false } });
    expect(wrapper.attributes("aria-hidden")).toBe("true");
    expect(wrapper.attributes()).toHaveProperty("inert");
    expect(wrapper.find("button, a, input").exists()).toBe(false);
    expect(wrapper.find(".ambient-stars").exists()).toBe(true);
    expect(wrapper.find(".ambient-petals").exists()).toBe(true);
    expect(wrapper.find(".ambient-moonlight").exists()).toBe(true);
    expect(wrapper.find(".ambient-trails").exists()).toBe(false);

    await wrapper.setProps({ meteors: true });
    expect(wrapper.find(".ambient-trails").exists()).toBe(true);
    expect(wrapper.find(".ambient-stars").exists()).toBe(true);
    expect(wrapper.find(".ambient-petals").exists()).toBe(true);
    expect(wrapper.find(".ambient-moonlight").exists()).toBe(true);
  });

  it("月色以有限的纯装饰图层呈现，不创建媒体或可聚焦元素", () => {
    wrapper = mount(AmbientBackdrop, { props: { meteors: false } });
    const moonlight = wrapper.get(".ambient-moonlight");
    expect(moonlight.find(".ambient-moon").exists()).toBe(true);
    expect(moonlight.find(".ambient-moon-halo").exists()).toBe(true);
    expect(moonlight.find(".ambient-moon-haze").exists()).toBe(true);
    expect(moonlight.findAll(".ambient-moon-mote")).toHaveLength(12);
    expect(
      moonlight.find("canvas, video, img, iframe, [tabindex]").exists(),
    ).toBe(false);
  });

  it("应用退到后台时暂停，返回时恢复，卸载后移除监听", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    wrapper = mount(AmbientBackdrop, { props: { meteors: false } });
    expect(wrapper.classes()).toContain("is-paused");

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await wrapper.vm.$nextTick();
    expect(wrapper.classes()).not.toContain("is-paused");

    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await wrapper.vm.$nextTick();
    expect(wrapper.classes()).toContain("is-paused");

    const callback = added.mock.calls.find(
      ([event]) => event === "visibilitychange",
    )?.[1];
    wrapper.unmount();
    wrapper = undefined;
    expect(callback).toBeTypeOf("function");
    expect(removed).toHaveBeenCalledWith("visibilitychange", callback);
  });
});
