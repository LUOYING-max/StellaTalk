import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { ElMessageBox } from "element-plus";
import OcTagLibrary from "../src/components/OcTagLibrary.vue";
import PersonasView from "../src/views/personas/PersonasView.vue";
import { OC_TAGS } from "../src/data/oc-tags";
import {
  selectedOcTagIds,
  stripOcTagBlock,
  updateOcTagSelection,
} from "../src/core/personas/oc-tag-prompt";
import { db } from "../src/data/db";
import { personalities } from "../src/data/personalities";
import {
  choosePersonality,
  openPersonalityPicker,
} from "./fixtures/personality-picker";
import { useWorkspaceStore } from "../src/stores/workspace";
import { seedTestPersonas } from "./fixtures/personas";
import * as files from "../src/core/platform/files";
import * as documents from "../src/core/memory/document";

let wrapper: VueWrapper | undefined;
let router: ReturnType<typeof createRouter> | undefined;
const tag = (name: string) => OC_TAGS.find((entry) => entry.name === name)!;
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  router?.options.history.destroy();
  router = undefined;
  vi.restoreAllMocks();
});

const dialogStub = {
  template: '<section><slot /><slot name="footer" /></section>',
};
async function openPicker(view: VueWrapper) {
  await view.get('[aria-label="选择 OC 标签"]').trigger("click");
}
async function applyTags(view: VueWrapper) {
  await view
    .findAll("button")
    .find((button) => button.text().startsWith("应用 "))!
    .trigger("click");
}
async function selectTag(view: VueWrapper, name: string, checked = true) {
  await openPicker(view);
  await view.get('input[aria-label="搜索 OC 标签"]').setValue(name);
  await view.get(`input[aria-label="${name}"]`).setValue(checked);
  await applyTags(view);
}
function mountLibrary(ids: string[] = []) {
  return mount(OcTagLibrary, {
    props: { modelValue: ids },
    global: { stubs: { AppDialog: dialogStub } },
  });
}

describe("OC 标签库选择界面", () => {
  it("主卡只展示摘要，按需选择和查看定义，应用后才更新父草稿", async () => {
    wrapper = mountLibrary();
    expect(wrapper.find(".oc-picker").exists()).toBe(false);
    await openPicker(wrapper);
    expect(wrapper.findAll(".oc-categories button")).toHaveLength(4);
    expect(wrapper.get<HTMLDetailsElement>(".oc-definition").element.open).toBe(
      false,
    );
    await wrapper.get('input[aria-label="三无"]').setValue(true);
    await wrapper.get('input[aria-label="天然呆"]').setValue(true);
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await wrapper.get('input[aria-label="搜索 OC 标签"]').setValue("黑兔");
    expect(wrapper.get(".oc-results-heading").text()).toContain(
      "全部分类搜索结果",
    );
    await wrapper.get('input[aria-label="黑兔人格"]').setValue(true);
    for (const value of Object.values(tag("黑兔人格").facets!))
      expect(wrapper.get(".oc-definition").text()).toContain(value);
    await applyTags(wrapper);
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual([
      tag("三无").id,
      tag("天然呆").id,
      tag("黑兔人格").id,
    ]);
    expect(wrapper.find(".oc-picker").exists()).toBe(false);
  });
  it("取消不更新，重新打开同步外部导入，停用后关闭且不可更改", async () => {
    wrapper = mountLibrary([tag("三无").id]);
    await openPicker(wrapper);
    await wrapper.get('input[aria-label="天然呆"]').setValue(true);
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await wrapper.setProps({ modelValue: [tag("天然呆").id] });
    await openPicker(wrapper);
    expect(
      wrapper.get<HTMLInputElement>('input[aria-label="天然呆"]').element
        .checked,
    ).toBe(true);
    expect(
      wrapper.get<HTMLInputElement>('input[aria-label="三无"]').element.checked,
    ).toBe(false);
    await wrapper.setProps({ disabled: true });
    expect(wrapper.find(".oc-picker").exists()).toBe(false);
    await wrapper.get('[aria-label="选择 OC 标签"]').trigger("click");
    expect(wrapper.find(".oc-picker").exists()).toBe(false);
    await wrapper.setProps({ disabled: false });
    await openPicker(wrapper);
    await wrapper.get(".oc-clear").trigger("click");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    await applyTags(wrapper);
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual([]);
  });
  it("定义只响应选择和键盘聚焦，鼠标和触屏掠过不切换定义", async () => {
    wrapper = mountLibrary();
    await openPicker(wrapper);
    await wrapper.get('input[aria-label="治愈系"]').setValue(true);
    const neighbor = wrapper
      .findAll(".oc-tag-choice")
      .find((choice) => choice.find('input[aria-label="怕生"]').exists())!;
    await neighbor.trigger("pointermove", { pointerType: "mouse" });
    await neighbor.trigger("pointermove", { pointerType: "touch" });
    expect(wrapper.get(".oc-definition strong").text()).toBe("治愈系");
    await wrapper.get('input[aria-label="天然呆"]').trigger("focus");
    expect(wrapper.get(".oc-definition strong").text()).toBe("天然呆");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
  });
  it("不同倾向仅提示，保留复杂人格组合，已选可筛选并移除", async () => {
    wrapper = mountLibrary();
    await openPicker(wrapper);
    await wrapper.get('input[aria-label="腹黑"]').setValue(true);
    await wrapper.get('input[aria-label="天然黑"]').setValue(true);
    expect(wrapper.get(".oc-conflicts").text()).toContain("有意盘算与无心捉弄");
    await wrapper.get(".oc-results-heading button").trigger("click");
    expect(wrapper.findAll(".oc-tag-choice")).toHaveLength(2);
    await wrapper
      .get('input[aria-label="搜索 OC 标签"]')
      .setValue("不存在的标签");
    expect(wrapper.get('[role="status"]').text()).toContain("没有找到");
    await applyTags(wrapper);
    const ids = [tag("腹黑").id, tag("天然黑").id];
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual(ids);
    await wrapper.setProps({ modelValue: ids });
    expect(wrapper.get(".oc-conflict-entry").text()).toContain("1 组");
    await wrapper.get('[aria-label="移除腹黑标签"]').trigger("click");
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual([
      tag("天然黑").id,
    ]);
  });
  it("主卡最多四个标签，保留全部选择", async () => {
    const ids = OC_TAGS.slice(0, 8).map((tag) => tag.id);
    wrapper = mountLibrary(ids);
    expect(wrapper.findAll(".oc-summary-tags button")).toHaveLength(5);
    expect(wrapper.get(".oc-library-entry").text()).toContain("已选 8");
    await openPicker(wrapper);
    await applyTags(wrapper);
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual(ids);
  });
});

describe("OC 标签与性格编辑保存", () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.delete();
    await db.open();
    await seedTestPersonas();
    setActivePinia(createPinia());
    await useWorkspaceStore().init();
  });
  async function open() {
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        "/settings/personas",
        "/settings/agent-tools",
        "/settings/connections",
      ].map((path) => ({
        path,
        component: { template: "<div />" },
      })),
    });
    await router.push("/settings/personas");
    await router.isReady();
    wrapper = mount(PersonasView, {
      global: {
        plugins: [router],
        stubs: {
          AppDialog: {
            template: '<section><slot /><slot name="footer" /></section>',
          },
        },
      },
    });
    await wrapper.get('[aria-label="编辑Stella"]').trigger("click");
    await edit();
    return wrapper;
  }
  async function edit() {
    await wrapper!.get('[aria-label="编辑性格"]').trigger("click");
    await flushPromises();
  }
  async function complete() {
    await wrapper!.get(".document-heading .primary").trigger("click");
    await vi.waitFor(() =>
      expect(wrapper!.find("#persona-form").exists()).toBe(true),
    );
  }
  async function save() {
    await wrapper!.get("#persona-form").trigger("submit");
    await vi.waitFor(() =>
      expect(wrapper!.find("#persona-form").exists()).toBe(false),
    );
  }

  it("正文隐藏自动段落，多选随性格保存，重进恢复且取消勾选可移除定义", async () => {
    const original = (await db.personas.get("persona-stella"))!;
    const view = await open();
    expect(view.find(".oc-picker").exists()).toBe(false);
    await selectTag(view, "三无");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      original.systemPrompt,
    );
    await view
      .get("#persona-prompt")
      .setValue("保留自己的完整设定\n\n说话自然。");
    await complete();
    expect(await db.personas.get(original.id)).toEqual(original);
    expect(view.get(".personality-details").text()).not.toContain("<!--");
    await save();
    const saved = (await db.personas.get(original.id))!;
    expect(selectedOcTagIds(saved.systemPrompt)).toEqual([tag("三无").id]);
    expect(saved.systemPrompt).toContain(tag("三无").description);
    expect(stripOcTagBlock(saved.systemPrompt)).toBe(
      "保留自己的完整设定\n\n说话自然。",
    );
    await view.get('[aria-label="编辑Stella"]').trigger("click");
    await edit();
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(true);
    expect(
      view.get<HTMLTextAreaElement>("#persona-prompt").element.value,
    ).not.toContain("<!--");
    await selectTag(view, "三无", false);
    await complete();
    await save();
    expect((await db.personas.get(original.id))?.systemPrompt).toBe(
      "保留自己的完整设定\n\n说话自然。",
    );
  });

  it("取消和浏览器返回丢弃标签草稿，完成后的父表单取消也不会持久化", async () => {
    const original = (await db.personas.get("persona-stella"))!;
    const view = await open();
    await selectTag(view, "三无");
    await view.get(".document-heading .btn:not(.primary)").trigger("click");
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    await edit();
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(false);
    await selectTag(view, "三无");
    router!.back();
    await vi.waitFor(() =>
      expect(view.find("#persona-form").exists()).toBe(true),
    );
    await edit();
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(false);
    await selectTag(view, "三无");
    await complete();
    await view
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(await db.personas.get(original.id)).toEqual(original);
  });

  it("切换预设保留标签，明确清空性格同时移除标签而不改变身份与记忆", async () => {
    const original = (await db.personas.get("persona-stella"))!;
    const view = await open();
    await selectTag(view, "三无");
    await choosePersonality(view, "幽幽");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      personalities[0]!.systemPrompt,
    );
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(true);
    expect(view.get('[aria-label="选择基础性格"]').text()).toContain("幽幽");
    vi.spyOn(ElMessageBox, "confirm").mockResolvedValue("confirm" as never);
    await choosePersonality(view, "空白");
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      "",
    );
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(false);
    await complete();
    await save();
    expect(await db.personas.get(original.id)).toMatchObject({
      name: original.name,
      avatar: original.avatar,
      memory: original.memory || "",
      systemPrompt: "",
    });
  });

  it("女频预设取消不改草稿，应用及自定义保留身份、自写介绍、记忆和OC标签", async () => {
    const original = (await db.personas.get("persona-stella"))!;
    const preset = personalities.find((entry) => entry.id === "qin-ye")!;
    const view = await open();
    await selectTag(view, "三无");
    const before =
      view.get<HTMLTextAreaElement>("#persona-prompt").element.value;
    const picker = await openPersonalityPicker(view);
    await picker
      .findAll(".personality-audiences button")
      .find((button) => button.text().startsWith("女频"))!
      .trigger("click");
    await picker.get('[aria-label="秦野"]').setValue();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      before,
    );
    await picker
      .findAll("button")
      .find((button) => button.text() === "取消")!
      .trigger("click");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      before,
    );
    await choosePersonality(view, "秦野", "女频");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      preset.systemPrompt,
    );
    expect(view.find('[aria-label="移除三无标签"]').exists()).toBe(true);
    await choosePersonality(view, "自定义", "女频");
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      preset.systemPrompt,
    );
    await complete();
    await save();
    expect(await db.personas.get(original.id)).toMatchObject({
      name: original.name,
      avatar: original.avatar,
      description: original.description,
      memory: original.memory || "",
      systemPrompt: updateOcTagSelection(preset.systemPrompt, [tag("三无").id]),
      temperature: preset.temperature,
    });
  });

  it("角色 JSON 导入恢复标签，导出携带完整定义而编辑框只展示正文", async () => {
    const original = (await db.personas.get("persona-stella"))!;
    const prompt = updateOcTagSelection("导入的人设正文", [tag("黑兔人格").id]);
    vi.spyOn(documents, "readMemoryDocument").mockResolvedValue({
      kind: "persona",
      document: {
        format: "stellatalk.persona",
        version: 1,
        name: original.name,
        description: original.description,
        systemPrompt: prompt,
        memory: "保留这段记忆",
      },
    });
    const exported = vi
      .spyOn(files, "exportTextFile")
      .mockResolvedValue("downloaded");
    const view = await open();
    const input = view.get<HTMLInputElement>('[aria-label="本地记忆文档"]');
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File(["{}"], "角色.json")],
    });
    await input.trigger("change");
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      "导入的人设正文",
    );
    expect(view.get(".oc-library-entry").text()).toContain("已选 1");
    await view.get('[aria-label="导出性格"]').trigger("click");
    expect(exported).toHaveBeenCalledWith({
      content: prompt,
      filename: `${original.name}-性格.md`,
      mimeType: "text/markdown;charset=utf-8",
    });
    await complete();
    await save();
    expect((await db.personas.get(original.id))?.systemPrompt).toBe(prompt);
  });

  it("切页签和修改草稿仍导出点击时的性格快照", async () => {
    const exported = vi
      .spyOn(files, "exportTextFile")
      .mockResolvedValue("downloaded");
    const view = await open();
    const name = (await db.personas.get("persona-stella"))!.name;
    await view.get("#persona-prompt").setValue("导出时的未保存性格");
    await view.get('[aria-label="导出性格"]').trigger("click");
    await view.get("#persona-prompt").setValue("之后继续输入的性格");
    await complete();
    await view.get("#persona-memory-tab").trigger("click");
    await flushPromises();
    expect(exported).toHaveBeenCalledWith({
      content: "导出时的未保存性格",
      filename: `${name}-性格.md`,
      mimeType: "text/markdown;charset=utf-8",
    });
  });

  it("追加 Markdown 正文保留已有标签，也合并文档内的完整标签段落", async () => {
    const imported = updateOcTagSelection("追加的角色背景", [
      tag("黑兔人格").id,
    ]);
    vi.spyOn(documents, "readMemoryDocument").mockResolvedValue({
      kind: "text",
      text: imported,
    });
    const view = await open();
    await view.get("#persona-prompt").setValue("已有正文");
    await selectTag(view, "三无");
    const input = view.get<HTMLInputElement>('[aria-label="本地记忆文档"]');
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [new File([imported], "角色.md")],
    });
    await input.trigger("change");
    await flushPromises();
    expect(view.get<HTMLTextAreaElement>("#persona-prompt").element.value).toBe(
      "已有正文\n\n追加的角色背景",
    );
    expect(view.get(".oc-library-entry").text()).toContain("已选 2");
    await complete();
    await save();
    expect(
      selectedOcTagIds((await db.personas.get("persona-stella"))!.systemPrompt),
    ).toEqual(
      selectedOcTagIds(
        updateOcTagSelection("", [tag("三无").id, tag("黑兔人格").id]),
      ),
    );
  });

  it("标签定义计入性格长度限制，超限时可移除标签恢复完成操作", async () => {
    const view = await open();
    await view.get("#persona-prompt").setValue("字".repeat(100000));
    await selectTag(view, "三无");
    expect(
      view.get(".document-heading .primary").attributes("disabled"),
    ).toBeDefined();
    expect(view.get('[role="alert"]').text()).toContain("100,000");
    await selectTag(view, "三无", false);
    expect(
      view.get(".document-heading .primary").attributes("disabled"),
    ).toBeUndefined();
  });
});
