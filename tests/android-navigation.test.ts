import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackButtonListenerEvent } from "@capacitor/app";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import {
  installAndroidBackNavigation,
  navigateBack,
} from "../src/core/platform/navigation";

const native = vi.hoisted(() => ({
  platform: "android",
  back: undefined as ((event: BackButtonListenerEvent) => void) | undefined,
  remove: vi.fn(async () => {}),
  exit: vi.fn(async () => {}),
  minimize: vi.fn(async () => {}),
  register: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => native.platform },
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: native.register,
    exitApp: native.exit,
    minimizeApp: native.minimize,
  },
}));

let stop: (() => void) | undefined;
let router: Router;
const back = vi.fn();
const replace = vi.fn<Router["replace"]>(async () => {});
const notify = vi.fn();
let routeChanged: (() => void) | undefined;
const routeResolver = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: "/settings/personas", component: { template: "<div />" } }],
});

function at(path: string, details: Record<string, unknown> = {}) {
  const url = new URL(path, "https://app.local");
  router.currentRoute.value = {
    path: url.pathname,
    fullPath: `${url.pathname}${url.search}${url.hash}`,
    query: Object.fromEntries(url.searchParams),
    hash: url.hash,
    params: {},
    meta: {},
    ...details,
  } as Router["currentRoute"]["value"];
  routeChanged?.();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-10T00:00:00Z"));
  back.mockReset();
  replace.mockReset().mockResolvedValue(undefined);
  notify.mockReset();
  routeChanged = undefined;
  native.platform = "android";
  native.back = undefined;
  native.register.mockImplementation(
    async (
      _name: string,
      callback: (event: BackButtonListenerEvent) => void,
    ) => {
      native.back = callback;
      return { remove: native.remove };
    },
  );
  router = {
    back,
    replace,
    resolve: routeResolver.resolve,
    afterEach: vi.fn((callback: () => void) => {
      routeChanged = callback;
      return () => {
        routeChanged = undefined;
      };
    }),
    options: { history: { state: { back: null } } },
    currentRoute: { value: {} },
  } as unknown as Router;
  at("/chats");
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  await Promise.resolve();
  expect(native.minimize).not.toHaveBeenCalled();
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function pressBack(canGoBack = false) {
  native.back?.({ canGoBack });
  await vi.advanceTimersByTimeAsync(0);
}

describe("Android back navigation", () => {
  it("does not register a native listener on the web", () => {
    native.platform = "web";
    stop = installAndroidBackNavigation(router);
    expect(native.register).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it("sends Escape to a dialog before navigating or exiting", async () => {
    document.body.innerHTML =
      '<section role="dialog"><button>Close</button></section>';
    const button = document.querySelector("button")!;
    button.focus();
    const escape = vi.fn();
    document.addEventListener("keydown", escape, { once: true });
    stop = installAndroidBackNavigation(router);
    await pressBack(true);
    expect(escape).toHaveBeenCalledOnce();
    expect(escape.mock.calls[0]?.[0].key).toBe("Escape");
    expect(back).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it("does not navigate through a dialog that refuses to close", async () => {
    document.body.innerHTML = '<section role="alertdialog">Busy</section>';
    stop = installAndroidBackNavigation(router);
    await pressBack();
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it.each(["personality", "memory"])(
    "returns from the full-page %s editor while its guide only explains the field",
    async (editor) => {
      at(`/settings/personas?editor=${editor}&draft=partner`);
      document.body.innerHTML =
        '<section data-onboarding-editor="personas"><textarea>Unsaved</textarea></section><div class="onboarding-guide is-editing"><section role="dialog">Guide hint</section></div>';
      await navigateBack(router);
      expect(replace).toHaveBeenCalledWith({
        path: "/settings/personas",
        query: {},
        hash: "",
      });
      expect(back).not.toHaveBeenCalled();
    },
  );

  it("dismisses the real editor modal before navigation when an informational guide follows it", async () => {
    at("/settings/personas");
    document.body.innerHTML =
      '<section id="real-editor" role="dialog"><input></section><div class="onboarding-guide is-editing"><section role="dialog">Guide hint</section></div>';
    const escape = vi.fn();
    document.getElementById("real-editor")!.addEventListener("keydown", escape);
    await navigateBack(router);
    expect(escape).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it("closes a visible page combobox before returning to its parent", async () => {
    at("/proactive");
    document.body.innerHTML =
      '<button id="partner" role="combobox" aria-expanded="true">Partner</button><button id="hidden" role="combobox" aria-expanded="true" hidden>Hidden</button>';
    const partner = document.getElementById("partner")!;
    const escape = vi.fn((event: Event) => {
      if ((event as KeyboardEvent).key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        partner.setAttribute("aria-expanded", "false");
      }
    });
    const hiddenEscape = vi.fn();
    partner.addEventListener("keydown", escape);
    document
      .getElementById("hidden")!
      .addEventListener("keydown", hiddenEscape);
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    expect(escape).toHaveBeenCalledOnce();
    expect(partner.getAttribute("aria-expanded")).toBe("false");
    expect(hiddenEscape).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
    await pressBack();
    expect(replace).toHaveBeenCalledWith("/tasks");
  });

  it("closes an expanded combobox before its containing dialog even when focus is elsewhere", async () => {
    at("/settings/personas");
    document.body.innerHTML =
      '<section role="dialog"><button id="close">Close</button><button id="model" role="combobox" aria-expanded="true">Model</button></section>';
    const dialog = document.querySelector("section")!;
    const model = document.getElementById("model")!;
    const dialogEscape = vi.fn(() => dialog.remove());
    const comboboxEscape = vi.fn((event: Event) => {
      event.stopPropagation();
      model.setAttribute("aria-expanded", "false");
    });
    dialog.addEventListener("keydown", dialogEscape);
    model.addEventListener("keydown", comboboxEscape);
    document.getElementById("close")!.focus();
    stop = installAndroidBackNavigation(router);
    await pressBack();
    expect(comboboxEscape).toHaveBeenCalledOnce();
    expect(dialogEscape).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(true);
    expect(replace).not.toHaveBeenCalled();
    await pressBack();
    expect(dialogEscape).toHaveBeenCalledOnce();
    expect(dialog.isConnected).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it("keeps page and older-dialog comboboxes untouched behind the top dialog", async () => {
    document.body.innerHTML =
      '<button id="page-picker" role="combobox" aria-expanded="true">Page picker</button><section role="dialog"><button id="old-picker" role="combobox" aria-expanded="true">Old picker</button></section><section role="dialog" id="top"><button>Close top</button></section>';
    const pagePicker = document.getElementById("page-picker")!;
    const olderPicker = document.getElementById("old-picker")!;
    const top = document.getElementById("top")!;
    const backgroundEscape = vi.fn();
    pagePicker.addEventListener("keydown", backgroundEscape);
    olderPicker.addEventListener("keydown", backgroundEscape);
    const topEscape = vi.fn(() => top.remove());
    top.addEventListener("keydown", topEscape);
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    expect(topEscape).toHaveBeenCalledOnce();
    expect(backgroundEscape).not.toHaveBeenCalled();
    expect(pagePicker.getAttribute("aria-expanded")).toBe("true");
    expect(olderPicker.getAttribute("aria-expanded")).toBe("true");
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
  });

  it.each(["more-menu", "theme-control"])(
    "closes %s before navigating",
    async (className) => {
      document.body.innerHTML = `<div class="${className}"><button aria-expanded="true">Menu</button></div>`;
      const click = vi.fn();
      document.querySelector("button")!.addEventListener("click", click);
      stop = installAndroidBackNavigation(router);
      await pressBack(true);
      expect(click).toHaveBeenCalledOnce();
      expect(back).not.toHaveBeenCalled();
      expect(native.minimize).not.toHaveBeenCalled();
    },
  );

  it("closes an open emoji menu and restores focus to its summary", async () => {
    document.body.innerHTML =
      '<details class="emoji-menu" open><summary>Emoji</summary><button>Face</button></details>';
    stop = installAndroidBackNavigation(router);
    await pressBack();
    expect(document.querySelector("details")!.open).toBe(false);
    expect(document.activeElement).toBe(document.querySelector("summary"));
    expect(native.exit).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it("ignores hidden dialogs and prompts at the app root despite native history", async () => {
    document.body.innerHTML =
      '<section role="dialog" style="display:none">Hidden</section>';
    stop = installAndroidBackNavigation(router, notify);
    await pressBack(true);
    expect(back).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
  });

  it("uses router history even if the native history flag is false", async () => {
    at("/chats/conversation");
    router.options.history.state.back = "/spaces";
    stop = installAndroidBackNavigation(router);
    await pressBack();
    expect(back).toHaveBeenCalledOnce();
  });

  it.each(["personality", "memory"])(
    "UI Back closes the %s editor through its matching parent history",
    async (editor) => {
      native.platform = "web";
      at(`/settings/personas?tab=mine&editor=${editor}&draft=p1#companions`);
      router.options.history.state.back =
        "/settings/personas?tab=mine#companions";
      await navigateBack(router);
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it.each(["personality", "memory"])(
    "Android Back closes the %s editor without skipping the partner form",
    async (editor) => {
      at(`/settings/personas?editor=${editor}&draft=p1`);
      router.options.history.state.back = "/settings/personas";
      stop = installAndroidBackNavigation(router, notify);
      await pressBack(true);
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it.each([null, "/settings/data", "/settings/personas", "/login"])(
    "direct editor entry preserves other query and hash despite history %s",
    async (previous) => {
      at("/settings/personas?tab=mine&editor=memory&draft=p1#companions");
      router.options.history.state.back = previous;
      stop = installAndroidBackNavigation(router, notify);
      await pressBack(true);
      expect(replace).toHaveBeenCalledWith({
        path: "/settings/personas",
        query: { tab: "mine" },
        hash: "#companions",
      });
      expect(back).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it("dismisses an editor overlay before returning to its partner form", async () => {
    at("/settings/personas?editor=personality&draft=p1");
    router.options.history.state.back = "/settings/personas";
    document.body.innerHTML = '<section role="dialog">Import memory</section>';
    const escape = vi.fn();
    document.addEventListener("keydown", escape, { once: true });
    await navigateBack(router);
    expect(escape).toHaveBeenCalledOnce();
    expect(escape.mock.calls[0]?.[0].key).toBe("Escape");
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("returns directly opened settings to the personal homepage", async () => {
    at("/settings/data");
    stop = installAndroidBackNavigation(router);
    await pressBack();
    expect(replace).toHaveBeenCalledWith("/chats?profile=1");
    expect(native.exit).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it.each(["system", "mine"])(
    "closes a directly opened %s sticker panel into the same conversation",
    async (section) => {
      at(`/chats/conversation/stickers/${section}`);
      router.currentRoute.value.params = { id: "conversation" };
      router.currentRoute.value.meta = { stickerPanel: section };
      stop = installAndroidBackNavigation(router);
      await pressBack(true);
      expect(replace).toHaveBeenCalledWith("/chats/conversation");
      expect(back).not.toHaveBeenCalled();
      expect(native.minimize).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it.each(["system", "mine"])(
    "uses existing conversation history to close the %s panel without adding another entry",
    async (section) => {
      at(`/chats/conversation/stickers/${section}`);
      router.currentRoute.value.params = { id: "conversation" };
      router.currentRoute.value.meta = { stickerPanel: section };
      router.options.history.state.back = "/chats/conversation";
      stop = installAndroidBackNavigation(router);
      await pressBack();
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      expect(native.minimize).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/settings/data",
    "/chats/other",
    "/chats/conversation/stickers/system",
  ])(
    "replaces a sticker panel with its conversation instead of following unrelated history %s",
    async (previous) => {
      at("/chats/conversation/stickers/mine");
      router.currentRoute.value.params = { id: "conversation" };
      router.currentRoute.value.meta = { stickerPanel: "mine" };
      router.options.history.state.back = previous;
      stop = installAndroidBackNavigation(router);
      await pressBack(true);
      expect(replace).toHaveBeenCalledWith("/chats/conversation");
      expect(back).not.toHaveBeenCalled();
      expect(native.minimize).not.toHaveBeenCalled();
    },
  );

  it("prompts first and exits only on a second root Back within two seconds", async () => {
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1999);
    await pressBack();
    expect(native.exit).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
  });

  it("prompts at the root despite router and native history instead of returning to detail", async () => {
    router.options.history.state.back = "/chats/conversation";
    stop = installAndroidBackNavigation(router, notify);
    await pressBack(true);
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("ignores a native-only history flag on a directly opened child page", async () => {
    at("/tasks/task/edit");
    stop = installAndroidBackNavigation(router);
    await pressBack(true);
    expect(replace).toHaveBeenCalledWith("/tasks");
    expect(back).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
  });

  it("returns from a conversation, then prompts before exiting the chat root", async () => {
    at("/chats/conversation");
    router.options.history.state.back = "/chats";
    back.mockImplementationOnce(() => {
      at("/chats");
      // A prior in-app swipe may have left a detail entry behind the root.
      router.options.history.state.back = "/chats/older-conversation";
    });
    stop = installAndroidBackNavigation(router, notify);
    await pressBack(true);
    expect(back).toHaveBeenCalledOnce();
    expect(native.minimize).not.toHaveBeenCalled();
    await pressBack(true);
    expect(back).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
  });

  it("returns the contacts panel to messages before offering exit", async () => {
    at("/chats?panel=contacts");
    router.options.history.state.back = "/spaces";
    stop = installAndroidBackNavigation(router);
    await pressBack(true);
    expect(replace).toHaveBeenCalledWith("/chats");
    expect(back).not.toHaveBeenCalled();
    expect(native.minimize).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
  });

  it("starts a fresh exit window after the two-second timeout", async () => {
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    await vi.advanceTimersByTimeAsync(2001);
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);
    await pressBack();
    expect(native.exit).toHaveBeenCalledOnce();
  });

  it("resets the exit window when a route changes away and back", async () => {
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    at("/settings/data");
    at("/chats");
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);
    await pressBack();
    expect(native.exit).toHaveBeenCalledOnce();
  });

  it.each([
    '<section role="dialog"><button>Close</button></section>',
    '<section class="media-viewer" role="dialog" aria-modal="true"><button>Close image</button></section>',
    '<div class="more-menu"><button aria-expanded="true">Menu</button></div>',
    '<details class="emoji-menu" open><summary>Emoji</summary><button>Face</button></details>',
  ])("clearing an overlay resets an armed exit window: %s", async (markup) => {
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    document.body.innerHTML = markup;
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledOnce();
    document.body.replaceChildren();
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);
    await pressBack();
    expect(native.exit).toHaveBeenCalledOnce();
  });

  it("requires the same two Back presses on the login root", async () => {
    at("/login");
    router.options.history.state.back = "/chats";
    stop = installAndroidBackNavigation(router, notify);
    await pressBack(true);
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    await pressBack(true);
    expect(native.exit).toHaveBeenCalledOnce();
  });

  it.each([
    ["/settings/connections", "/settings/data"],
    ["/settings/personas", "/settings/data"],
    ["/settings/agent-tools", "/settings/data"],
    ["/settings/data", "/chats?profile=1"],
    ["/settings/data?section=appearance", "/settings/data"],
    ["/settings/data?section=chat", "/settings/data"],
    ["/settings/data?section=backup", "/settings/data"],
    ["/settings/data?section=diagnostics", "/settings/data"],
    ["/settings/data?section=privacy", "/settings/data"],
    ["/settings/data?section=background", "/settings/data?section=chat"],
    ["/chats/official-feedback", "/settings/data"],
    ["/profile", "/chats"],
    ["/moments/post-id", "/moments"],
    ["/personas/partner-id", "/moments"],
    ["/settings/computer", "/chats"],
    ["/tasks/task/edit", "/tasks"],
    ["/tasks", "/settings/data"],
    ["/spaces/group/edit", "/chats?panel=contacts"],
    ["/spaces/group/edit?from=spaces", "/spaces"],
    ["/spaces", "/chats?panel=contacts"],
    ["/proactive", "/tasks"],
    ["/proactive?conversation=conversation", "/chats/conversation/info"],
    ["/chats/conversation", "/chats"],
    ["/chats?panel=contacts", "/chats"],
  ])("returns direct entry %s to its parent %s", async (path, parent) => {
    at(path);
    stop = installAndroidBackNavigation(router, notify);
    await pressBack(true);
    expect(replace).toHaveBeenCalledWith(parent);
    expect(back).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
  });

  it.each([
    ["/settings/data?section=appearance", "/settings/data"],
    ["/settings/data?section=chat", "/settings/data"],
    ["/settings/data?section=backup", "/settings/data"],
    ["/settings/data?section=diagnostics", "/settings/data"],
    ["/settings/data?section=privacy", "/settings/data"],
    ["/settings/data?section=background", "/settings/data?section=chat"],
    ["/chats/official-feedback", "/settings/data"],
  ])(
    "uses matching parent history when returning from %s",
    async (path, parent) => {
      at(path);
      router.options.history.state.back = parent;
      stop = installAndroidBackNavigation(router, notify);
      await pressBack(true);
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/settings/data?section=appearance", "/settings/data"],
    ["/settings/data?section=chat", "/settings/data"],
    ["/settings/data?section=backup", "/settings/data"],
    ["/settings/data?section=diagnostics", "/settings/data"],
    ["/settings/data?section=privacy", "/settings/data"],
    ["/settings/data?section=background", "/settings/data?section=chat"],
    ["/chats/official-feedback", "/settings/data"],
  ])(
    "returns %s to its parent instead of unrelated history",
    async (path, parent) => {
      at(path);
      router.options.history.state.back = "/chats?profile=1";
      stop = installAndroidBackNavigation(router, notify);
      await pressBack(true);
      expect(replace).toHaveBeenCalledWith(parent);
      expect(back).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it("returns from directly opened settings through the personal homepage before chats", async () => {
    at("/settings/personas");
    replace.mockImplementation(async (path) => {
      at(path as string);
    });
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    expect(router.currentRoute.value.path).toBe("/settings/data");
    await pressBack();
    expect(router.currentRoute.value.fullPath).toBe("/chats?profile=1");
    // App consumes this legacy command and opens its drawer; Back dismisses
    // that overlay before the root chat can arm the exit prompt.
    at("/chats");
    document.body.innerHTML = '<section role="dialog">个人主页</section>';
    const dismiss = () => document.body.replaceChildren();
    document.addEventListener("keydown", dismiss, { once: true });
    await pressBack();
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(notify).not.toHaveBeenCalled();
    await pressBack();
    expect(notify).toHaveBeenCalledWith("再按一次退出");
    expect(native.exit).not.toHaveBeenCalled();
  });

  it.each([
    "/login",
    "/login?next=%2Fchats",
    "https://example.com/settings",
    "//example.com/settings",
    "javascript:history.back()",
    "/settings/personas",
  ])(
    "ignores unusable history %s and chooses the page parent",
    async (previous) => {
      at("/settings/personas");
      router.options.history.state.back = previous;
      stop = installAndroidBackNavigation(router, notify);
      await pressBack(true);
      expect(back).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith("/settings/data");
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it.each(["/settings/connections", "/tasks/task/edit", "/spaces/group/edit"])(
    "prefers usable internal history for %s",
    async (path) => {
      at(path);
      router.options.history.state.back = "/chats/conversation";
      stop = installAndroidBackNavigation(router, notify);
      await pressBack();
      expect(back).toHaveBeenCalledOnce();
      expect(replace).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it.each([null, "/settings/data", "/chats/other", "/chats/conversation/info"])(
    "returns conversation info to its own chat despite history %s",
    async (previous) => {
      at("/chats/conversation/info", {
        name: "conversation-info",
        params: { id: "conversation" },
      });
      router.options.history.state.back = previous;
      stop = installAndroidBackNavigation(router, notify);
      await pressBack();
      expect(replace).toHaveBeenCalledWith("/chats/conversation");
      expect(back).not.toHaveBeenCalled();
      expect(native.exit).not.toHaveBeenCalled();
    },
  );

  it("uses matching chat history for conversation info", async () => {
    at("/chats/conversation/info", {
      name: "conversation-info",
      params: { id: "conversation" },
    });
    router.options.history.state.back = "/chats/conversation";
    stop = installAndroidBackNavigation(router, notify);
    await pressBack();
    expect(back).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shares parent navigation with a UI Back without registering native listeners", async () => {
    native.platform = "web";
    at("/tasks/task/edit");
    await navigateBack(router);
    expect(replace).toHaveBeenCalledWith("/tasks");
    expect(native.register).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
  });

  it("a UI Back dismisses an image overlay before navigating", async () => {
    native.platform = "web";
    at("/chats/conversation");
    document.body.innerHTML =
      '<section class="media-viewer" role="dialog" aria-modal="true"><button>Close image</button></section>';
    const image = document.querySelector("section")!;
    const escape = vi.fn((event: Event) => {
      if ((event as KeyboardEvent).key === "Escape") image.remove();
    });
    image.addEventListener("keydown", escape);
    await navigateBack(router);
    expect(escape).toHaveBeenCalledOnce();
    expect(document.querySelector(".media-viewer")).toBeNull();
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(native.exit).not.toHaveBeenCalled();
  });

  it("removes a listener registered after disposal and ignores late events", async () => {
    let finish!: (handle: { remove: typeof native.remove }) => void;
    native.register.mockImplementation(
      (_name: string, callback: typeof native.back) => {
        native.back = callback;
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    );
    stop = installAndroidBackNavigation(router);
    stop();
    stop();
    await pressBack();
    expect(native.exit).not.toHaveBeenCalled();
    finish({ remove: native.remove });
    await Promise.resolve();
    await Promise.resolve();
    expect(native.remove).toHaveBeenCalledOnce();
  });
});
