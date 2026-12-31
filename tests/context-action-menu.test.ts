import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ContextActionMenu from "../src/components/ContextActionMenu.vue";
import type { ContextAction } from "../src/components/context-action-menu";

const actions: ContextAction[] = [
  { id: "copy", label: "复制" },
  { id: "quote", label: "引用" },
  { id: "delete", label: "删除", danger: true },
];
let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function render(items = actions) {
  const anchor = document.createElement("p");
  anchor.textContent = "需要操作的消息";
  document.body.append(anchor);
  wrapper = mount(ContextActionMenu, {
    attachTo: document.body,
    props: { label: "消息操作", anchor, actions: items },
  });
  await flushPromises();
  return { view: wrapper, anchor };
}

describe("消息操作卡片", () => {
  it("显示图标和三个操作，点击只派发所选操作", async () => {
    const { view } = await render();
    expect(view.get('[role="menu"]').attributes("aria-orientation")).toBe(
      "horizontal",
    );
    expect(
      view.findAll('[role="menuitem"]').map((item) => item.text()),
    ).toEqual(["复制", "引用", "删除"]);
    for (const item of view.findAll('[role="menuitem"]'))
      expect(item.get("svg").attributes("aria-hidden")).toBe("true");
    await view.findAll("button")[0]!.trigger("click");
    expect(view.emitted("select")).toEqual([["copy"]]);
    expect(view.emitted("close")).toBeUndefined();
  });

  it("阻止系统选字和原生菜单，不关闭操作卡片", async () => {
    const { view } = await render();
    for (const type of ["selectstart", "contextmenu"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      view.get("button span").element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(view.emitted("close")).toBeUndefined();
  });

  it("键盘导航跳过禁用操作，Escape和Tab可关闭", async () => {
    const { view } = await render([
      actions[0]!,
      { ...actions[1]!, disabled: true },
      actions[2]!,
    ]);
    const buttons = view.findAll("button");
    expect(document.activeElement).toBe(buttons[0]!.element);
    await buttons[0]!.trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[2]!.element);
    await buttons[2]!.trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[0]!.element);
    await buttons[0]!.trigger("keydown", { key: "End" });
    expect(document.activeElement).toBe(buttons[2]!.element);
    await buttons[2]!.trigger("keydown", { key: "Home" });
    expect(document.activeElement).toBe(buttons[0]!.element);
    await buttons[0]!.trigger("keydown", { key: "Escape" });
    await buttons[0]!.trigger("keydown", { key: "Tab" });
    expect(view.emitted("close")).toHaveLength(2);
    expect(view.emitted("select")).toBeUndefined();
  });

  it("窄屏内定位并在顶部空间不足时翻转，尺寸变化后重新锚定", async () => {
    vi.stubGlobal("innerWidth", 320);
    vi.stubGlobal("innerHeight", 640);
    let anchorBounds = new DOMRect(280, 16, 40, 48);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("context-action-menu")
          ? new DOMRect(0, 0, 224, 80)
          : anchorBounds;
      },
    );
    const { view } = await render();
    expect(view.classes()).toContain("menu-below");
    expect(view.attributes("style")).toContain("left: 84px");
    expect(view.attributes("style")).toContain("top: 74px");
    anchorBounds = new DOMRect(40, 400, 240, 48);
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect(view.classes()).not.toContain("menu-below");
    expect(view.attributes("style")).toContain("left: 48px");
    expect(view.attributes("style")).toContain("top: 310px");
  });
});
