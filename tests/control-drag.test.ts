import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installControlDragGuard } from "../src/core/platform/control-drag";

let stop: (() => void) | undefined;

function render(html: string, selector: string) {
  document.body.innerHTML = html;
  return document.querySelector(selector)!;
}

function drag(target: EventTarget) {
  const event = new Event("dragstart", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  stop = installControlDragGuard();
});

afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
});

describe("native control drag protection", () => {
  it.each([
    ['<a href="/chats/a"><span><img alt="avatar" /></span></a>', "img"],
    ['<a href="/chats/a"><span>Open conversation</span></a>', "span"],
    ['<button><svg><path d="M0 0h1" /></svg></button>', "path"],
    ["<details><summary><span>Options</span></summary></details>", "span"],
    ['<span role="button"><span>Preview</span></span>', "span span"],
    ['<span role="link"><span>Open</span></span>', "span span"],
    ['<span role="menuitem"><span>Delete</span></span>', "span span"],
    ['<img alt="avatar" />', "img"],
    ['<svg><path d="M0 0h1" /></svg>', "path"],
  ])(
    "cancels native dragging from a control or its icon: %s",
    (html, selector) => {
      expect(drag(render(html, selector)).defaultPrevented).toBe(true);
    },
  );

  it("keeps ordinary message text draggable and leaves its selection intact", () => {
    const target = render(
      '<article><p id="message">Selectable text</p></article>',
      "p",
    );
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(target);
    selection.removeAllRanges();
    selection.addRange(range);

    expect(drag(target).defaultPrevented).toBe(false);
    expect(selection.toString()).toBe("Selectable text");
    selection.removeAllRanges();
  });

  it.each([
    ['<a href="/settings"><input value="editable" /></a>', "input"],
    ['<a href="/settings"><textarea>editable</textarea></a>', "textarea"],
    [
      '<div contenteditable="true"><a href="/chats/a">Editable link</a></div>',
      "a",
    ],
    ['<div contenteditable><img alt="Editable image" /></div>', "img"],
    [
      '<div contenteditable="plaintext-only"><span role="button">Editable text</span></div>',
      "span",
    ],
    [
      '<div contenteditable="false"><div contenteditable="true"><img alt="Editable image" /></div></div>',
      "img",
    ],
  ])(
    "leaves editable content drag and selection behavior alone: %s",
    (html, selector) => {
      expect(drag(render(html, selector)).defaultPrevented).toBe(false);
    },
  );

  it("protects noneditable controls inside an editable region", () => {
    const target = render(
      '<div contenteditable="true"><span contenteditable="false"><img alt="Fixed avatar" /></span></div>',
      "img",
    );
    expect(drag(target).defaultPrevented).toBe(true);
  });

  it("does not stop propagation or interfere with click and custom long-press events", () => {
    const target = render("<button><span>Action</span></button>", "span");
    const button = target.closest("button")!;
    const dragged = vi.fn((event: Event) =>
      expect(event.defaultPrevented).toBe(true),
    );
    const clicked = vi.fn();
    const pressed = vi.fn();
    const menu = vi.fn((event: Event) => event.preventDefault());
    button.addEventListener("dragstart", dragged);
    button.addEventListener("click", clicked);
    button.addEventListener("pointerdown", pressed);
    button.addEventListener("contextmenu", menu);

    drag(target);
    const press = new Event("pointerdown", { bubbles: true, cancelable: true });
    const context = new Event("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    target.dispatchEvent(press);
    target.dispatchEvent(context);
    target.dispatchEvent(click);

    expect(dragged).toHaveBeenCalledOnce();
    expect(pressed).toHaveBeenCalledOnce();
    expect(press.defaultPrevented).toBe(false);
    expect(menu).toHaveBeenCalledOnce();
    expect(context.defaultPrevented).toBe(true);
    expect(clicked).toHaveBeenCalledOnce();
    expect(click.defaultPrevented).toBe(false);
  });

  it("covers controls added later and releases the listener on disposal", () => {
    const button = document.createElement("button");
    button.innerHTML = "<span>New action</span>";
    document.body.append(button);
    expect(drag(button.firstElementChild!).defaultPrevented).toBe(true);

    stop!();
    stop = undefined;
    expect(drag(button.firstElementChild!).defaultPrevented).toBe(false);
  });
});
