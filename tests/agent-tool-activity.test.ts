import { afterEach, describe, expect, it } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import AgentToolActivity from "../src/components/AgentToolActivity.vue";
import {
  confirmToolExecution,
  requestToolConfirmation,
} from "../src/core/agent/confirmation";
import type { ToolExecution } from "../src/data/models";

let wrapper: VueWrapper | undefined;
const controllers: AbortController[] = [];
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  for (const controller of controllers.splice(0)) controller.abort();
});
function execution(status: ToolExecution["status"]): ToolExecution {
  return {
    id: "execution-1",
    name: "create_reminder",
    label: "创建提醒",
    status,
    startedAt: 1000,
    summary: "明天上午 8 点提醒你喝水",
  };
}
describe("聊天中的真实工具记录", () => {
  it.each(["running", "success", "cancelled", "rejected"] as const)(
    "图片与表情的 %s 调用静默展示，保留原始记录",
    (status) => {
      const media: ToolExecution = {
        ...execution(status),
        name: "send_media",
        label: "发送图片或表情",
        summary: '{"sent":[{"id":"photo","kind":"image"}]}',
      };
      wrapper = mount(AgentToolActivity, {
        props: { executions: [media] },
      });
      expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
      expect(wrapper.text()).not.toContain("发送图片或表情");
      expect(wrapper.props()).toMatchObject({ executions: [media] });
    },
  );
  it("混合工具只统计可见记录，发图不改变其他工具完成状态", async () => {
    wrapper = mount(AgentToolActivity, {
      props: {
        executions: [
          {
            ...execution("running"),
            id: "media-1",
            name: "send_media",
            label: "发送图片或表情",
          },
          execution("success"),
        ],
      },
    });
    expect(wrapper.findAll(".tool-executions > li")).toHaveLength(1);
    expect(wrapper.get(".tool-count").text()).toBe("1");
    expect(wrapper.text()).toContain("已使用工具");
    expect(wrapper.text()).toContain("创建提醒");
    expect(wrapper.text()).not.toContain("发送图片或表情");
    expect(wrapper.find(".tool-spinner").exists()).toBe(false);
    expect(wrapper.get<HTMLDetailsElement>("details").element.open).toBe(false);
    await wrapper.setProps({
      executions: [{ ...execution("success"), name: "send_media" }],
    });
    expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
  });
  it("发图失败隐藏工具条，原始失败记录仍保留", () => {
    wrapper = mount(AgentToolActivity, {
      props: {
        executions: [
          {
            ...execution("error"),
            name: "send_media",
            label: "发送图片或表情",
            summary: "伙伴素材已变化，请重新读取后再发送。",
          },
        ],
      },
    });
    expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
    expect(wrapper.props()).toMatchObject({
      executions: [{ status: "error" }],
    });
  });
  it("运行时展开，完成后自动收起，并保留结果与耗时", async () => {
    wrapper = mount(AgentToolActivity, {
      props: { executions: [execution("running")] },
    });
    expect(wrapper.get<HTMLDetailsElement>("details").element.open).toBe(true);
    expect(wrapper.text()).toContain("正在使用工具");
    await wrapper.setProps({
      executions: [{ ...execution("success"), completedAt: 2400 }],
    });
    expect(wrapper.get<HTMLDetailsElement>("details").element.open).toBe(false);
    expect(wrapper.text()).toContain("明天上午 8 点提醒你喝水");
    expect(wrapper.text()).toContain("1.4s");
  });
  it.each(["create_reminder", "send_media"])(
    "%s 只为当前会话仍在等待的操作提供确认，并防止重复点按",
    async (name) => {
      const controller = new AbortController();
      controllers.push(controller);
      const pending = requestToolConfirmation(
        "conversation-1",
        "execution-1",
        controller.signal,
      );
      wrapper = mount(AgentToolActivity, {
        props: {
          executions: [{ ...execution("awaiting_confirmation"), name }],
          conversationId: "conversation-1",
        },
      });
      const approve = wrapper
        .findAll("button")
        .find((button) => button.text() === "确认执行")!;
      await approve.trigger("click");
      expect(wrapper.emitted("confirm")).toEqual([
        [{ id: "execution-1", approved: true }],
      ]);
      expect(approve.attributes("disabled")).toBeDefined();
      await approve.trigger("click");
      expect(wrapper.emitted("confirm")).toHaveLength(1);
      confirmToolExecution("conversation-1", "execution-1", true);
      expect(await pending).toBe(true);
      await flushPromises();
      expect(wrapper.findAll("button")).toHaveLength(0);
    },
  );
  it("历史确认卡和其他会话的操作不能再次执行", async () => {
    const controller = new AbortController();
    controllers.push(controller);
    const pending = requestToolConfirmation(
      "another-conversation",
      "execution-1",
      controller.signal,
    );
    void pending.catch(() => {});
    wrapper = mount(AgentToolActivity, {
      props: {
        executions: [execution("awaiting_confirmation")],
        conversationId: "history-conversation",
      },
    });
    expect(wrapper.findAll("button")).toHaveLength(0);
    expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
  });
  it.each(["error", "cancelled", "rejected"] as const)(
    "工具 %s 后隐藏工具条",
    (status) => {
      wrapper = mount(AgentToolActivity, {
        props: {
          executions: [
            {
              ...execution(status),
              summary: "服务没有响应，请重试。",
              arguments: '{"url":"https://private-tool-arguments.example/"}',
            },
          ],
        },
      });
      expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
      expect(wrapper.html()).not.toContain("private-tool-arguments.example");
    },
  );
  it("成功与失败混合只统计并展示成功记录，最后一个运行失败后不留下空壳", async () => {
    wrapper = mount(AgentToolActivity, {
      props: {
        executions: [
          execution("success"),
          { ...execution("error"), id: "failed", label: "失败操作" },
          { ...execution("cancelled"), id: "cancelled", label: "取消操作" },
        ],
      },
    });
    expect(wrapper.get(".tool-count").text()).toBe("1");
    expect(wrapper.findAll(".tool-executions > li")).toHaveLength(1);
    expect(wrapper.text()).toContain("已使用工具");
    expect(wrapper.text()).not.toContain("失败操作");
    expect(wrapper.text()).not.toContain("取消操作");
    await wrapper.setProps({ executions: [execution("running")] });
    expect(wrapper.get(".tool-count").text()).toBe("1");
    expect(wrapper.text()).toContain("正在使用工具");
    await wrapper.setProps({ executions: [execution("error")] });
    expect(wrapper.find(".agent-tool-activity").exists()).toBe(false);
  });
});
