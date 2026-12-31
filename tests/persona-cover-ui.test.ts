import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Persona } from "../src/data/models";

const api = vi.hoisted(() => ({
  prepare: vi.fn(),
  save: vi.fn(),
  stats: vi.fn(),
  accountId: "account-a",
  database: {},
}));
vi.mock("../src/core/media/background", async (original) => ({
  ...(await original<typeof import("../src/core/media/background")>()),
  prepareBackground: api.prepare,
}));
vi.mock("../src/core/account/private-vault", () => ({
  saveCloudPersonaCover: api.save,
}));
vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({
      status: "authenticated",
      user: { id: "account-a" },
      accessToken: "token-a",
    }),
  };
});
vi.mock("../src/data/db", () => ({
  activeAccountId: () => api.accountId,
  db: { settings: { db: api.database } },
}));
vi.mock("../src/core/moments", () => ({ getMomentStats: api.stats }));
vi.mock("../src/components/MomentSettings.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("../src/components/MomentFeed.vue", () => ({
  default: { template: "<div />" },
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => workspace,
}));

import PersonaProfileView from "../src/views/moments/PersonaProfileView.vue";
import { authState } from "../src/core/auth/session";
const mutableSession = authState as unknown as {
  status: string;
  user: { id: string } | null;
  accessToken: string | null;
};

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const workspace = reactive({
  personas: [] as Persona[],
  connections: [],
  refresh: vi.fn(),
  notify: vi.fn(),
  createChat: vi.fn(),
});
let saved: Persona[];
let wrapper: VueWrapper | undefined;
function persona(id = "first", cover?: string): Persona {
  return {
    id,
    name: id === "first" ? "汐汐" : "另一位伙伴",
    avatar: "星",
    cover,
    description: "简介",
    systemPrompt: "人格",
    memory: "记忆",
    connectionId: "",
    model: "",
    temperature: 0.7,
    maxOutputTokens: 2048,
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
  };
}
async function render(cover?: string, preview = false) {
  saved = [persona("first", cover), persona("second")];
  workspace.personas = structuredClone(saved);
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/moments/personas/:id", component: PersonaProfileView },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/moments/personas/first");
  await router.isReady();
  wrapper = mount(PersonaProfileView, {
    attachTo: document.body,
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  await flushPromises();
  return router;
}
function button(text: string) {
  const result = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((item) => item.textContent?.trim() === text);
  expect(result, `button: ${text}`).toBeTruthy();
  return result!;
}
async function open() {
  (
    document.querySelector('[aria-label="更换主页封面"]') as HTMLButtonElement
  ).click();
  await flushPromises();
}
async function choose() {
  const input = document.querySelector<HTMLInputElement>(
    '[aria-label="选择伙伴封面图片"]',
  )!;
  Object.defineProperty(input, "files", {
    value: [new File(["image"], "封面.png", { type: "image/png" })],
    configurable: true,
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await flushPromises();
}
beforeEach(() => {
  vi.clearAllMocks();
  mutableSession.status = "authenticated";
  mutableSession.user = { id: "account-a" };
  mutableSession.accessToken = "token-a";
  api.accountId = "account-a";
  api.prepare.mockResolvedValue(PNG);
  api.stats.mockResolvedValue({ postCount: 1, imageCount: 0, commentCount: 0 });
  api.save.mockImplementation(
    async (id: string, cover: string, current: () => boolean) => {
      if (!current()) throw new Error("已切换");
      const item = saved.find((entry) => entry.id === id)!;
      item.cover = cover;
      return structuredClone(item);
    },
  );
  workspace.refresh.mockImplementation(async () => {
    workspace.personas = structuredClone(saved);
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = "";
});

it("previews a selection without changing the page and Cancel discards it", async () => {
  await render();
  await open();
  await choose();
  expect(
    document.querySelector<HTMLImageElement>(".persona-cover-preview img")?.src,
  ).toBe(PNG);
  expect(document.querySelector(".moment-profile-cover img")).toBeNull();
  button("取消").click();
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(api.save).not.toHaveBeenCalled();
  await open();
  expect(document.querySelector(".persona-cover-preview img")).toBeNull();
});

it("saves the chosen cover to that partner and displays it after a fresh mount", async () => {
  await render();
  await open();
  await choose();
  expect(api.prepare).toHaveBeenCalledWith(expect.any(File), {
    maxLength: 512 * 1024,
  });
  button("保存封面").click();
  await flushPromises();
  expect(api.save).toHaveBeenCalledWith("first", PNG, expect.any(Function));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(workspace.notify).toHaveBeenCalledWith("主页封面已保存。", "success");
  expect(
    document.querySelector<HTMLImageElement>(".moment-profile-cover img")?.src,
  ).toBe(PNG);
  expect(workspace.personas[1]?.cover).toBeUndefined();
  const router = wrapper!.vm.$router;
  wrapper!.unmount();
  wrapper = mount(PersonaProfileView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  expect(
    document.querySelector<HTMLImageElement>(".moment-profile-cover img")?.src,
  ).toBe(PNG);
});

it("keeps the selected file and draft while the same partner refreshes", async () => {
  await render();
  let processed!: (cover: string) => void;
  api.prepare.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        processed = resolve;
      }),
  );
  await open();
  await choose();
  saved[0]!.memory = "后台刚写入的新记忆";
  await workspace.refresh();
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(button("正在处理…").disabled).toBe(true);
  processed(PNG);
  await flushPromises();
  await workspace.refresh();
  await flushPromises();
  expect(
    document.querySelector<HTMLImageElement>(".persona-cover-preview img")?.src,
  ).toBe(PNG);
  expect(button("保存封面").disabled).toBe(false);
  button("保存封面").click();
  await flushPromises();
  expect(api.save).toHaveBeenCalledWith("first", PNG, expect.any(Function));
  expect(workspace.notify).toHaveBeenCalledWith("主页封面已保存。", "success");
});

it("restores the default only after Save and allows cancellation first", async () => {
  await render(PNG);
  await open();
  button("恢复默认").click();
  await flushPromises();
  expect(document.querySelector(".persona-cover-preview img")).toBeNull();
  expect(document.querySelector(".moment-profile-cover img")).not.toBeNull();
  expect(api.save).not.toHaveBeenCalled();
  button("取消").click();
  await flushPromises();
  expect(document.querySelector(".moment-profile-cover img")).not.toBeNull();
  await open();
  button("恢复默认").click();
  await flushPromises();
  button("保存封面").click();
  await flushPromises();
  expect(api.save).toHaveBeenCalledWith("first", "", expect.any(Function));
  expect(document.querySelector(".moment-profile-cover img")).toBeNull();
});

it("shows processing and saving states, retaining the preview on a failed save", async () => {
  await render();
  let processed!: (cover: string) => void;
  api.prepare.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        processed = resolve;
      }),
  );
  await open();
  await choose();
  expect(button("正在处理…").disabled).toBe(true);
  expect(button("保存封面").disabled).toBe(true);
  processed(PNG);
  await flushPromises();
  let reject!: (error: Error) => void;
  api.save.mockImplementationOnce(
    () =>
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
  );
  button("保存封面").click();
  await flushPromises();
  expect(button("正在保存…").disabled).toBe(true);
  expect(button("取消").disabled).toBe(true);
  (
    document.querySelector('[aria-label="关闭弹窗"]') as HTMLButtonElement
  ).click();
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  reject(new Error("网络暂不可用"));
  await flushPromises();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "网络暂不可用",
  );
  expect(document.querySelector(".persona-cover-preview img")).not.toBeNull();
  expect(button("保存封面").disabled).toBe(false);
  expect(document.querySelector(".moment-profile-cover img")).toBeNull();
});

it("ignores late file processing after route changes, cancellation or partner deletion", async () => {
  const router = await render();
  let processed!: (cover: string) => void;
  api.prepare.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        processed = resolve;
      }),
  );
  await open();
  await choose();
  await router.push("/moments/personas/second");
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await open();
  processed(PNG);
  await flushPromises();
  expect(document.querySelector(".persona-cover-preview img")).toBeNull();
  expect(button("保存封面").disabled).toBe(true);
  workspace.personas = [];
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(api.save).not.toHaveBeenCalled();
});

it("closes drafts when the authenticated account changes and ignores late save UI updates", async () => {
  await render();
  await open();
  await choose();
  let finish!: (value: Persona) => void;
  api.save.mockImplementationOnce(
    () =>
      new Promise<Persona>((resolve) => {
        finish = resolve;
      }),
  );
  button("保存封面").click();
  await flushPromises();
  mutableSession.accessToken = "token-b";
  mutableSession.user = { id: "account-b" };
  api.accountId = "account-b";
  workspace.personas = [persona("first")];
  await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  finish(persona("first", PNG));
  await flushPromises();
  expect(workspace.refresh).not.toHaveBeenCalled();
  expect(workspace.notify).not.toHaveBeenCalled();
  expect(document.querySelector(".moment-profile-cover img")).toBeNull();
});

it("never exposes the cover editor in a swipe preview", async () => {
  await render(PNG, true);
  expect(document.querySelector('[aria-label="更换主页封面"]')).toBeNull();
  expect(
    document.querySelector<HTMLImageElement>(".moment-profile-cover img")?.src,
  ).toBe(PNG);
});
