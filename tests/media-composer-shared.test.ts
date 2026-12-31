import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import MediaComposer from "../src/components/MediaComposer.vue";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import type {
  MessageAttachment,
  Persona,
  PersonaMedia,
} from "../src/data/models";
import { prepareImageAttachment } from "../src/core/media/attachments";
import { saveCloudPersonaMediaLibrary } from "../src/core/account/private-vault";

const session = vi.hoisted(() => ({ accessToken: "shared-test-token" }));
vi.mock("../src/core/auth/session", async (original) => ({
  ...(await original()),
  authState: session,
}));
vi.mock("../src/core/media/attachments", async (original) => ({
  ...(await original<typeof import("../src/core/media/attachments")>()),
  prepareImageAttachment: vi.fn(),
}));
vi.mock("../src/core/account/private-vault", () => ({
  saveCloudPersonaMediaLibrary: vi.fn(),
}));

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const gif = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const imageFile = () =>
  new File(
    [Uint8Array.from(atob(png), (char) => char.charCodeAt(0))],
    "开心.png",
    { type: "image/png" },
  );
const persona: Persona = {
  id: "shared-persona",
  name: "伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
let view: VueWrapper | undefined;

beforeEach(async () => {
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("crypto", webcrypto);
  session.accessToken = "shared-test-token";
  deactivateAccountDatabase();
  localStorage.clear();
  await db.delete();
  await db.open();
  await db.personas.put(persona);
  vi.mocked(prepareImageAttachment).mockImplementation(
    (file, kind = "image", options = {}) =>
      repository.saveMedia(file, {
        kind,
        name: file instanceof File ? file.name : "图片",
        width: 1,
        height: 1,
        current: options.current,
      }),
  );
  vi.mocked(saveCloudPersonaMediaLibrary).mockImplementation(
    async (id, kind, items, current = () => true) => {
      if (!current()) throw new Error("素材已切换");
      const selected = (await db.personas.get(id))!;
      const updated = {
        ...selected,
        mediaLibrary: [
          ...(selected.mediaLibrary ?? []).filter((item) => item.kind !== kind),
          ...items,
        ],
      };
      await db.personas.put(updated);
      return updated;
    },
  );
});
afterEach(async () => {
  view?.unmount();
  view = undefined;
  await flushPromises();
  await db.delete();
  deactivateAccountDatabase();
  await db.delete();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function mounted(selected: Persona = persona) {
  view = mount(MediaComposer, {
    props: {
      modelValue: [],
      conversationId: "shared-chat",
      disabled: false,
      persona: selected,
      "onUpdate:modelValue": (value: MessageAttachment[]) => {
        void view?.setProps({ modelValue: value });
      },
    },
    global: { stubs: { MessageMedia: { template: "<span />" } } },
  });
  return view;
}
async function openMine() {
  await view!.get('[aria-label="打开表情包"]').trigger("click");
  await view!
    .findAll('[aria-label="表情库切换"] button')
    .find((button) => button.text().includes("我的表情"))!
    .trigger("click");
  await flushPromises();
}
async function importSticker() {
  const input = view!.get<HTMLInputElement>('[aria-label="导入表情文件"]');
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [imageFile()],
  });
  await input.trigger("change");
  await flushPromises();
}
async function imported() {
  await vi.waitFor(() =>
    expect(view!.get('[role="status"]').text()).toContain("已导入 1 个表情"),
  );
}

describe("user and partner shared sticker library", () => {
  it.each([
    ["image/png", png, "image/jpeg"],
    ["image/gif", gif, "image/jpeg"],
    ["image/gif", gif, "application/octet-stream"],
  ])(
    "imports mislabeled %s into both local and partner libraries",
    async (mimeType, data, declaredType) => {
      const actual = await vi.importActual<
        typeof import("../src/core/media/attachments")
      >("../src/core/media/attachments");
      vi.mocked(prepareImageAttachment).mockImplementation(
        actual.prepareImageAttachment,
      );
      vi.stubGlobal(
        "Image",
        class {
          naturalWidth = 1;
          naturalHeight = 1;
          onload?: () => void;
          set src(_value: string) {
            queueMicrotask(() => this.onload?.());
          }
        },
      );
      const wrapper = mounted();
      await openMine();
      const input = wrapper.get<HTMLInputElement>(
        '[aria-label="导入表情文件"]',
      );
      Object.defineProperty(input.element, "files", {
        configurable: true,
        value: [
          new File(
            [Uint8Array.from(atob(data), (char) => char.charCodeAt(0))],
            "mislabelled.jpg",
            { type: declaredType },
          ),
        ],
      });
      await input.trigger("change");
      await imported();
      expect((await db.media.toArray())[0]!.mimeType).toBe(mimeType);
      expect((await db.personas.get(persona.id))!.mediaLibrary).toEqual([
        expect.objectContaining({
          kind: "sticker",
          url: `data:${mimeType};base64,${data}`,
        }),
      ]);
      expect(wrapper.get('[role="status"]').text()).not.toContain("失败");
    },
  );

  it("imports locally and merges the partner's canonical library without duplicating the panel tile", async () => {
    const existing: PersonaMedia = {
      id: "old-sticker",
      kind: "sticker",
      name: "晚安",
      url: `data:image/gif;base64,${gif}`,
      createdAt: 1,
    };
    const photo: PersonaMedia = {
      id: "photo",
      kind: "image",
      name: "图片",
      url: `data:image/png;base64,${png}`,
      createdAt: 1,
    };
    const selected = { ...persona, mediaLibrary: [photo, existing] };
    await db.personas.put(selected);
    const wrapper = mounted(selected);
    await openMine();
    await importSticker();
    await imported();
    expect(await db.stickers.count()).toBe(1);
    const saved = (await db.personas.get(persona.id))!;
    expect(saved.mediaLibrary).toEqual([
      photo,
      existing,
      expect.objectContaining({
        kind: "sticker",
        name: "开心",
        url: `data:image/png;base64,${png}`,
      }),
    ]);
    expect(wrapper.emitted("libraryChanged")).toEqual([[]]);
    await wrapper.setProps({ persona: saved });
    expect(wrapper.findAll(".sticker-tile")).toHaveLength(3);
    expect(wrapper.findAll('[aria-label="添加表情 开心"]')).toHaveLength(1);
    expect(wrapper.find('[aria-label="添加共享表情 开心"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('[aria-label="共享表情给伙伴 开心"]').exists()).toBe(
      false,
    );
    expect(wrapper.text()).toContain("伙伴共享");
    await wrapper.get('[aria-label="添加共享表情 晚安"]').trigger("click");
    await vi.waitFor(() =>
      expect(
        (wrapper.props() as { modelValue: unknown[] }).modelValue,
      ).toHaveLength(1),
    );
    await wrapper.get('[aria-label="添加表情 开心"]').trigger("click");
    await vi.waitFor(() =>
      expect(
        (wrapper.props() as { modelValue: unknown[] }).modelValue,
      ).toHaveLength(2),
    );
  });

  it("preserves successful local imports and reports when the partner library save fails", async () => {
    vi.mocked(saveCloudPersonaMediaLibrary).mockRejectedValueOnce(
      new Error("云端暂不可用"),
    );
    const wrapper = mounted();
    await openMine();
    await importSticker();
    await imported();
    expect(wrapper.get('[role="status"]').text()).toContain(
      "本机表情已保留，共享给伙伴失败：云端暂不可用",
    );
    expect(await db.stickers.count()).toBe(1);
    expect(await db.media.count()).toBe(1);
    expect(wrapper.find('[aria-label="添加表情 开心"]').exists()).toBe(true);
    expect(wrapper.emitted("libraryChanged")).toBeUndefined();
    expect((await db.personas.get(persona.id))!.mediaLibrary).toBeUndefined();
  });

  it("lets an existing local sticker join the same partner library", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "开心",
      width: 1,
      height: 1,
    });
    const sticker = await repository.addSticker(attachment, "开心");
    const wrapper = mounted();
    await openMine();
    await wrapper.get('[aria-label="共享表情给伙伴 开心"]').trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.get('[role="status"]').text()).toBe(
        "已加入伙伴共享表情库。",
      ),
    );
    const saved = (await db.personas.get(persona.id))!;
    expect(saved.mediaLibrary).toEqual([
      expect.objectContaining({
        id: `local-sticker:${sticker.id}`,
        name: "开心",
        kind: "sticker",
      }),
    ]);
    expect(await db.stickers.count()).toBe(1);
    expect(wrapper.emitted("libraryChanged")).toEqual([[]]);
  });

  it("keeps canonical image and GIF selection available to the user's draft", async () => {
    const shared: PersonaMedia = {
      id: "shared-gif",
      kind: "sticker",
      name: "晚安",
      url: `data:image/gif;base64,${gif}`,
      createdAt: 1,
    };
    const wrapper = mounted({ ...persona, mediaLibrary: [shared] });
    await openMine();
    await wrapper.get('[aria-label="添加共享表情 晚安"]').trigger("click");
    await vi.waitFor(() =>
      expect(wrapper.emitted("update:modelValue")).toHaveLength(1),
    );
    expect(wrapper.emitted("update:modelValue")![0]![0]).toEqual([
      expect.objectContaining({
        name: "晚安",
        kind: "sticker",
        mimeType: "image/gif",
      }),
    ]);
    expect(await db.stickers.count()).toBe(0);
  });

  it.each(["conversation", "partner", "session", "account"] as const)(
    "cancels a pending import after the %s changes",
    async (change) => {
      const source = db.media.db;
      const wrapper = mounted();
      let finish!: (value: MessageAttachment) => void;
      vi.mocked(prepareImageAttachment).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const addSticker = vi.spyOn(repository, "addSticker");
      const cleanup = vi
        .spyOn(repository, "cleanupMedia")
        .mockResolvedValue(undefined);
      await importSticker();
      if (change === "conversation")
        await wrapper.setProps({ conversationId: "other-chat" });
      if (change === "partner")
        await wrapper.setProps({
          persona: { ...persona, id: "other-partner" },
        });
      if (change === "session") session.accessToken = "other-token";
      if (change === "account")
        await activateAccountDatabase("shared-sticker-other-account");
      finish({
        id: "late",
        kind: "sticker",
        name: "开心",
        mimeType: "image/png",
        size: 68,
      });
      await flushPromises();
      expect(addSticker).not.toHaveBeenCalled();
      expect(saveCloudPersonaMediaLibrary).not.toHaveBeenCalled();
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
      expect(
        cleanup.mock.calls.some(
          ([ids, database]) => ids.includes("late") && database === source,
        ),
      ).toBe(true);
    },
  );

  it("imported stickers inherit the selected custom character with no pet configured", async () => {
    const configured = { ...persona, mediaPackIds: { sticker: "custom:绯英" } };
    await db.personas.put(configured);
    const wrapper = mounted();
    await wrapper.setProps({ persona: configured });
    await openMine();
    await importSticker();
    await vi.waitFor(() =>
      expect(saveCloudPersonaMediaLibrary).toHaveBeenCalledOnce(),
    );
    expect(vi.mocked(saveCloudPersonaMediaLibrary).mock.calls[0]![2]).toEqual([
      expect.objectContaining({
        name: "开心",
        kind: "sticker",
        characterId: "custom:绯英",
      }),
    ]);
  });

  it("does not publish a late shared save result into a switched conversation", async () => {
    const wrapper = mounted();
    let finish!: (value: Persona) => void;
    vi.mocked(saveCloudPersonaMediaLibrary).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await openMine();
    await importSticker();
    await vi.waitFor(() =>
      expect(saveCloudPersonaMediaLibrary).toHaveBeenCalledOnce(),
    );
    const current = vi.mocked(saveCloudPersonaMediaLibrary).mock.calls[0]![3]!;
    await wrapper.setProps({ conversationId: "other-chat" });
    expect(current()).toBe(false);
    finish(persona);
    await flushPromises();
    expect(wrapper.emitted("libraryChanged")).toBeUndefined();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(await db.stickers.count()).toBe(1);
  });

  it("blocks selection, removal and sharing from a panel loaded for another account", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "开心",
      width: 1,
      height: 1,
    });
    await repository.addSticker(attachment, "开心");
    const wrapper = mounted();
    await openMine();
    const remove = vi.spyOn(repository, "removeSticker");
    const touch = vi.spyOn(repository, "touchSticker");
    await activateAccountDatabase("shared-sticker-other-account");
    await wrapper.get('[aria-label="添加表情 开心"]').trigger("click");
    await wrapper.get('[aria-label="移除表情 开心"]').trigger("click");
    await wrapper.get('[aria-label="共享表情给伙伴 开心"]').trigger("click");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
    expect(touch).not.toHaveBeenCalled();
    expect(saveCloudPersonaMediaLibrary).not.toHaveBeenCalled();
    expect(wrapper.get('[role="status"]').text()).toContain("账号或会话已切换");
  });
});
