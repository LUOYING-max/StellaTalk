import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import { installRouteNavigation } from "../src/core/platform/route-navigation";

let router: Router;
let content: HTMLElement;
let shell: HTMLElement;
let stop: () => void;
let lazy: ReturnType<typeof vi.fn>;

async function flush() {
  await flushPromises();
  await nextTick();
}

function approach(href: string, event = "pointerover") {
  const link = document.createElement("a");
  link.href = href;
  const label = document.createElement("span");
  link.append(label);
  shell.append(link);
  label.dispatchEvent(new Event(event, { bubbles: true }));
  return link;
}

beforeEach(async () => {
  const page = { template: "<div />" };
  lazy = vi.fn(async () => page);
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: page },
      { path: "/settings/data", component: page },
      { path: "/settings/personas", component: page },
      { path: "/chats/:id", component: lazy },
      { path: "/settings", redirect: "/settings/data" },
    ],
  });
  await router.push("/settings/data");
  shell = document.createElement("div");
  shell.className = "app-shell";
  content = document.createElement("main");
  shell.append(content);
  document.body.append(shell);
  stop = installRouteNavigation(router, () => content);
});

afterEach(() => {
  stop();
  document.body.replaceChildren();
});

describe("route navigation responsiveness", () => {
  it.each(["pointerover", "pointerdown", "focusin"])(
    "%s preloads the approached lazy route without navigation, guards or mounting",
    async (event) => {
      const guard = vi.fn();
      router.beforeEach(guard);
      approach("/chats/first", event);
      approach("/chats/second", event);
      await flush();
      expect(lazy).toHaveBeenCalledOnce();
      expect(guard).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe("/settings/data");
      await router.push("/chats/first");
      expect(lazy).toHaveBeenCalledOnce();
    },
  );

  it("also recognizes Android hash links", async () => {
    approach("/#/chats/first", "pointerdown");
    await flush();
    expect(lazy).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });

  it("ignores external, download, new-window and redirect links", async () => {
    approach("https://example.org/chats/first");
    approach("/settings");
    const download = approach("/chats/first", "unused");
    download.download = "chat";
    download.dispatchEvent(new Event("pointerover", { bubbles: true }));
    const blank = approach("/chats/first", "unused");
    blank.target = "_blank";
    blank.dispatchEvent(new Event("focusin", { bubbles: true }));
    const external = approach("/chats/first", "unused");
    external.rel = "external";
    external.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await flush();
    expect(lazy).not.toHaveBeenCalled();
  });

  it("a failed speculative import can be retried by the next intent or click", async () => {
    lazy.mockRejectedValueOnce(new Error("offline"));
    approach("/chats/first");
    await flush();
    approach("/chats/first", "focusin");
    await flush();
    expect(lazy).toHaveBeenCalledTimes(2);
    await router.push("/chats/first");
    expect(lazy).toHaveBeenCalledTimes(2);
  });

  it("starts a new content screen at top and restores the previous screen", async () => {
    content.scrollTop = 480;
    content.scrollLeft = 20;
    await router.push("/settings/personas");
    await nextTick();
    expect(content.scrollTop).toBe(0);
    expect(content.scrollLeft).toBe(0);
    content.scrollTop = 125;
    await router.push("/settings/data");
    await nextTick();
    expect(content.scrollTop).toBe(480);
    expect(content.scrollLeft).toBe(20);
    await router.push("/settings/personas");
    await nextTick();
    expect(content.scrollTop).toBe(125);
  });

  it("settings sections start at top and restore their parent scroll position", async () => {
    content.scrollTop = 480;
    await router.push("/settings/data?section=chat");
    await nextTick();
    expect(content.scrollTop).toBe(0);
    content.scrollTop = 120;
    await router.push("/settings/data?section=background");
    await nextTick();
    expect(content.scrollTop).toBe(0);
    await router.replace("/settings/data?section=chat");
    await nextTick();
    expect(content.scrollTop).toBe(120);
    await router.replace("/settings/data");
    await nextTick();
    expect(content.scrollTop).toBe(480);
  });

  it("query-only editor changes preserve the current scroll position", async () => {
    await router.push("/settings/personas");
    content.scrollTop = 320;
    await router.push("/settings/personas?editor=personality");
    await nextTick();
    expect(content.scrollTop).toBe(320);
  });

  it("aborted navigation does not move the current screen", async () => {
    content.scrollTop = 260;
    router.beforeEach(() => false);
    await router.push("/settings/personas");
    await nextTick();
    expect(content.scrollTop).toBe(260);
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });

  it("cleanup removes route hooks and speculative loading listeners", async () => {
    stop();
    approach("/chats/first");
    await flush();
    expect(lazy).not.toHaveBeenCalled();
    content.scrollTop = 220;
    await router.push("/settings/personas");
    await nextTick();
    expect(content.scrollTop).toBe(220);
  });
});
