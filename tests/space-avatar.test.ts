import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import { isAvatarImage, prepareAvatar } from "../src/core/media/avatar";
import SpaceEditView from "../src/views/spaces/SpaceEditView.vue";
import SpacesView from "../src/views/spaces/SpacesView.vue";
import ChatsView from "../src/views/chat/ChatsView.vue";

vi.mock("../src/core/media/avatar", async (original) => ({
  ...(await original<typeof import("../src/core/media/avatar")>()),
  prepareAvatar: vi.fn(),
}));

const picture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
const anotherPicture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=";
let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
  vi.mocked(prepareAvatar).mockReset();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
});

async function opened(path = "/spaces/new/edit") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/spaces", component: SpacesView },
      { path: "/spaces/:id/edit", component: SpaceEditView },
      { path: "/chats", component: ChatsView },
      { path: "/settings/personas", component: { template: "<div />" } },
      { path: "/settings/connections", component: { template: "<div />" } },
      { path: "/settings/computer", component: { template: "<div />" } },
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      global: {
        plugins: [router],
        stubs: {
          ChatListPanel: {
            template: "<button @click=\"$emit('new-chat')\">新建聊天</button>",
          },
          AppDialog: {
            template:
              '<section role="dialog"><slot /><slot name="footer" /></section>',
          },
        },
      },
    },
  );
  await flushPromises();
  return { view: wrapper, router };
}

async function chooseFile(view: VueWrapper) {
  const file = new File(["local fixture image"], "group-avatar.png", {
    type: "image/png",
  });
  const input = view.get<HTMLInputElement>('[aria-label="群聊头像文件"]');
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [file],
  });
  await input.trigger("change");
  return file;
}

async function fillGroup(view: VueWrapper) {
  await view.get("#space-name").setValue("本地头像群");
  await button(view, "使用文字图标").trigger("click");
  await view.get("#space-icon").setValue("📚");
  await view.findAll(".persona-choice")[0]!.trigger("click");
}

function button(view: VueWrapper, text: string) {
  return view.findAll("button").find((entry) => entry.text() === text)!;
}

describe("群聊本地头像", () => {
  it("新建时预填名称和本地纯色头像，选好成员后可直接保存", async () => {
    const { view } = await opened();
    const name = view.get<HTMLInputElement>("#space-name").element.value;
    const avatar = view.get(".large-space-icon img").attributes("src")!;
    expect(name.trim()).not.toBe("");
    expect(avatar).toMatch(/^data:image\/png;base64,/u);
    expect(isAvatarImage(avatar)).toBe(true);
    expect(view.find(".icon-options").exists()).toBe(false);
    expect(view.find(".color-options").exists()).toBe(false);
    await view.findAll(".persona-choice")[0]!.trigger("click");
    await view.get("form.space-editor").trigger("submit");
    await vi.waitFor(async () => expect(await db.spaces.count()).toBe(1));
    expect((await db.spaces.toArray())[0]).toEqual(
      expect.objectContaining({ name, icon: avatar }),
    );
  });

  it("打开并保存既有群聊时保留名称、文字头像和底色", async () => {
    const store = useWorkspaceStore();
    await repository.saveSpace(
      {
        id: "existing-space",
        name: "原来的群聊",
        description: "保留这段简介",
        icon: "研",
        color: "#acebad",
        groupPrompt: "",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 4,
        createdAt: 1,
        updatedAt: 2,
      },
      [
        {
          spaceId: "existing-space",
          personaId: store.personas[0]!.id,
          sortOrder: 0,
          isModerator: false,
        },
      ],
    );
    await store.refresh();
    const { view } = await opened("/spaces/existing-space/edit");
    expect(view.get<HTMLInputElement>("#space-name").element.value).toBe(
      "原来的群聊",
    );
    expect(view.get<HTMLInputElement>("#space-icon").element.value).toBe("研");
    await view.get("form.space-editor").trigger("submit");
    await vi.waitFor(async () =>
      expect(
        (await db.spaces.get("existing-space"))?.updatedAt,
      ).toBeGreaterThan(2),
    );
    expect(await db.spaces.get("existing-space")).toEqual(
      expect.objectContaining({
        name: "原来的群聊",
        icon: "研",
        color: "#acebad",
        description: "保留这段简介",
      }),
    );
  });

  it("上传压缩图后保存，重开编辑和群列表、快速新建群入口均显示图片", async () => {
    vi.mocked(prepareAvatar).mockResolvedValue(picture);
    const { view, router } = await opened();
    await fillGroup(view);
    const file = await chooseFile(view);
    await flushPromises();
    expect(prepareAvatar).toHaveBeenCalledWith(file, expect.any(Function));
    expect(view.get(".large-space-icon img").attributes("src")).toBe(picture);
    await view.get("form.space-editor").trigger("submit");
    await vi.waitFor(async () => expect(await db.spaces.count()).toBe(1));
    await flushPromises();
    const saved = (await db.spaces.toArray())[0]!;
    expect(saved.icon).toBe(picture);
    expect(view.get(".space-symbol img").attributes("src")).toBe(picture);
    await router.push(`/spaces/${saved.id}/edit`);
    await flushPromises();
    expect(view.get(".large-space-icon img").attributes("src")).toBe(picture);
    expect(
      view
        .findAll("input")
        .some((input) => (input.element as HTMLInputElement).value === picture),
    ).toBe(false);
    await router.push("/chats?new=1");
    await flushPromises();
    await button(view, "群聊").trigger("click");
    expect(
      view
        .get('.contact-row[aria-label="进入本地头像群"] img')
        .attributes("src"),
    ).toBe(picture);
  });

  it("图片可替换，切回文字图标沿用上传前输入且持久化", async () => {
    vi.mocked(prepareAvatar)
      .mockResolvedValueOnce(picture)
      .mockResolvedValueOnce(anotherPicture);
    const { view } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    await flushPromises();
    await chooseFile(view);
    await flushPromises();
    expect(view.get(".large-space-icon img").attributes("src")).toBe(
      anotherPicture,
    );
    await button(view, "使用文字图标").trigger("click");
    expect(view.find(".large-space-icon img").exists()).toBe(false);
    expect(view.get(".large-space-icon").text()).toBe("📚");
    await view.get("form.space-editor").trigger("submit");
    await vi.waitFor(async () =>
      expect((await db.spaces.toArray())[0]?.icon).toBe("📚"),
    );
  });

  it("解码期间阻止保存，完成后才能保存新头像", async () => {
    let resolve!: (avatar: string) => void;
    vi.mocked(prepareAvatar).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const save = vi.spyOn(repository, "saveSpace");
    const { view } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    expect(button(view, "正在处理头像…").attributes("disabled")).toBeDefined();
    await view.get("form.space-editor").trigger("submit");
    expect(save).not.toHaveBeenCalled();
    resolve(picture);
    await flushPromises();
    await view.get("form.space-editor").trigger("submit");
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].icon).toBe(picture);
  });

  it("上传期间改选文字后，迟到图片不会覆盖选择", async () => {
    let resolve!: (avatar: string) => void;
    vi.mocked(prepareAvatar).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { view } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    await view.get("#space-icon").setValue("☕");
    resolve(picture);
    await flushPromises();
    expect(view.find(".large-space-icon img").exists()).toBe(false);
    expect(view.get(".large-space-icon").text()).toBe("☕");
    expect(button(view, "保存群聊").attributes("disabled")).toBeUndefined();
  });

  it("连续换图只应用最后选择的图片，旧上传失败不覆盖状态", async () => {
    let rejectFirst!: (error: Error) => void;
    let resolveLast!: (avatar: string) => void;
    vi.mocked(prepareAvatar)
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectFirst = reject;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveLast = resolve;
        }),
      );
    const { view } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    await chooseFile(view);
    resolveLast(anotherPicture);
    await flushPromises();
    rejectFirst(new Error("旧头像解码失败"));
    await flushPromises();
    expect(view.get(".large-space-icon img").attributes("src")).toBe(
      anotherPicture,
    );
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(button(view, "保存群聊").attributes("disabled")).toBeUndefined();
  });

  it("取消编辑时作废未完成的上传，不写入群聊资料", async () => {
    let resolve!: (avatar: string) => void;
    vi.mocked(prepareAvatar).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const save = vi.spyOn(repository, "saveSpace");
    const { view, router } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    await router.push("/spaces");
    resolve(picture);
    await flushPromises();
    expect(view.find(".space-editor").exists()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(await db.spaces.count()).toBe(0);
  });

  it("无效文件显示错误并保留原图，blob 临时地址也不会成为头像", async () => {
    vi.mocked(prepareAvatar)
      .mockResolvedValueOnce(picture)
      .mockRejectedValueOnce(new Error("头像仅支持 JPEG、PNG 或 WebP 图片。"))
      .mockResolvedValueOnce("blob:invalid-avatar");
    const { view } = await opened();
    await fillGroup(view);
    await chooseFile(view);
    await flushPromises();
    await chooseFile(view);
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("头像仅支持");
    expect(view.get(".large-space-icon img").attributes("src")).toBe(picture);
    await chooseFile(view);
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toContain("头像处理失败");
    expect(view.get(".large-space-icon img").attributes("src")).toBe(picture);
    expect(view.find('img[src^="blob:"]').exists()).toBe(false);
  });
});
