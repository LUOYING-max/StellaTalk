import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { useWorkspaceStore } from "../src/stores/workspace";
import { prepareAvatar } from "../src/core/media/avatar";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { choosePersonality } from "./fixtures/personality-picker";

vi.mock("../src/core/media/avatar", async (original) => ({
  ...(await original<typeof import("../src/core/media/avatar")>()),
  prepareAvatar: vi.fn(),
}));

const picture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await seedTestPersonas();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
  vi.mocked(prepareAvatar).mockReset();
});

async function mounted() {
  const routes = [
    "/settings/personas",
    "/settings/connections",
    "/settings/data",
    "/chats/:id",
  ].map((path) => ({ path, component: { template: "<div />" } }));
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push("/settings/personas");
  await router.isReady();
  const wrapper = mount(PersonasView, {
    global: {
      plugins: [router],
      stubs: {
        AppDialog: {
          props: ["title"],
          template:
            '<section><h2>{{ title }}</h2><slot /><slot name="footer" /></section>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}

async function chooseFile(wrapper: Awaited<ReturnType<typeof mounted>>) {
  const file = new File(["local image"], "avatar.png", { type: "image/png" });
  const input = wrapper.get<HTMLInputElement>('[aria-label="AI 头像文件"]');
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [file],
  });
  await input.trigger("change");
  return file;
}

describe("AI 本地头像", () => {
  it("新伙伴默认随机名字和纯色头像，选定性格后可直接保存且重开保持原值", async () => {
    const wrapper = await mounted();
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "创建伙伴")!
      .trigger("click");
    const name = wrapper.get<HTMLInputElement>("#persona-name").element.value;
    const avatar = wrapper.get(".persona-identity img").attributes("src");
    expect(name.trim()).not.toBe("");
    expect(avatar).toMatch(/^data:image\/png;base64,/);
    expect(wrapper.find(".avatar-options").exists()).toBe(false);
    await wrapper.get('[aria-label="编辑性格"]').trigger("click");
    await flushPromises();
    expect(
      wrapper.get<HTMLTextAreaElement>("#persona-prompt").element.value,
    ).toBe("");
    await choosePersonality(wrapper, "幽幽");
    await wrapper.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>("#persona-name").element.value).toBe(
      name,
    );
    expect(wrapper.get(".persona-identity img").attributes("src")).toBe(avatar);
    await wrapper.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect(
        (await db.personas.toArray()).find((persona) => persona.name === name)
          ?.avatar,
      ).toBe(avatar);
      expect(wrapper.find("#persona-form").exists()).toBe(false);
    });
    await wrapper.get(`[aria-label="编辑${name}"]`).trigger("click");
    expect(wrapper.get<HTMLInputElement>("#persona-name").element.value).toBe(
      name,
    );
    expect(wrapper.get(".persona-identity img").attributes("src")).toBe(avatar);
    await wrapper.get('[aria-label="编辑性格"]').trigger("click");
    await flushPromises();
    await choosePersonality(wrapper, "陆执", "女频");
    await wrapper.get(".document-heading .btn.primary").trigger("click");
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>("#persona-name").element.value).toBe(
      name,
    );
    expect(wrapper.get(".persona-identity img").attributes("src")).toBe(avatar);
    wrapper.unmount();
  });

  it("上传后保存为图片，刷新后仍渲染图片且不塞入文字输入", async () => {
    vi.mocked(prepareAvatar).mockResolvedValue(picture);
    let wrapper = await mounted();
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    const originalDescription = (await db.personas.get("persona-stella"))!
      .description;
    expect(wrapper.find("#persona-avatar").exists()).toBe(false);
    const file = await chooseFile(wrapper);
    await flushPromises();
    expect(prepareAvatar).toHaveBeenCalledWith(file, expect.any(Function));
    expect(wrapper.get(".persona-identity img").attributes("src")).toBe(
      picture,
    );
    expect(wrapper.find("#persona-avatar").exists()).toBe(false);
    await wrapper.get("#persona-form").trigger("submit");
    await vi.waitFor(async () => {
      expect((await db.personas.get("persona-stella"))?.avatar).toBe(picture);
      expect((await db.personas.get("persona-stella"))?.description).toBe(
        originalDescription,
      );
      // Cloud-enabled saves refresh the store asynchronously; remount only
      // after the visible list has caught up with the persisted avatar.
      expect(
        useWorkspaceStore().personas.find(
          (persona) => persona.id === "persona-stella",
        )?.avatar,
      ).toBe(picture);
    });
    wrapper.unmount();
    wrapper = await mounted();
    expect(wrapper.get(".persona-card img").attributes("src")).toBe(picture);
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    expect(wrapper.find("#persona-avatar").exists()).toBe(false);
    expect(
      wrapper
        .findAll("input")
        .some((input) => (input.element as HTMLInputElement).value === picture),
    ).toBe(false);
    wrapper.unmount();
  });

  it("移除更多资料后仍保留已有图片和介绍，名字可单独修改", async () => {
    const persona = (await db.personas.get("persona-stella"))!;
    await repository.savePersona({ ...persona, avatar: picture });
    await useWorkspaceStore().refresh();
    const wrapper = await mounted();
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    expect(
      wrapper
        .findAll("summary")
        .some((summary) => summary.text() === "更多资料"),
    ).toBe(false);
    expect(wrapper.find(".remove-avatar").exists()).toBe(false);
    expect(wrapper.find("#persona-description").exists()).toBe(false);
    await wrapper.get("#persona-name").setValue("新的名字");
    expect(wrapper.get(".persona-identity img").attributes("src")).toBe(
      picture,
    );
    expect(wrapper.find("#persona-avatar").exists()).toBe(false);
    await wrapper.get("#persona-form").trigger("submit");
    await vi.waitFor(async () =>
      expect(await db.personas.get("persona-stella")).toMatchObject({
        name: "新的名字",
        avatar: picture,
        description: persona.description,
        systemPrompt: persona.systemPrompt,
      }),
    );
    wrapper.unmount();
  });

  it("处理失败时显示错误并保留原头像", async () => {
    vi.mocked(prepareAvatar).mockRejectedValue(
      new Error("头像仅支持 JPEG、PNG 或 WebP 图片。"),
    );
    const wrapper = await mounted();
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    const original = wrapper.get(".persona-identity .user-avatar").text();
    await chooseFile(wrapper);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain("头像仅支持");
    expect(wrapper.get(".persona-identity .user-avatar").text()).toBe(original);
    expect(
      wrapper
        .findAll("button")
        .find((button) => button.text() === "保存伙伴")!
        .attributes("disabled"),
    ).toBeUndefined();
    wrapper.unmount();
  });

  it("上传中取消编辑并重新打开时不会被旧图片结果覆盖", async () => {
    let resolve!: (avatar: string) => void;
    vi.mocked(prepareAvatar).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const wrapper = await mounted();
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    const avatar = wrapper.get(".persona-identity .user-avatar").text();
    await chooseFile(wrapper);
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    resolve(picture);
    await flushPromises();
    expect(wrapper.get(".persona-identity .user-avatar").text()).toBe(avatar);
    expect(wrapper.find(".persona-identity img").exists()).toBe(false);
    wrapper.unmount();
  });
});
