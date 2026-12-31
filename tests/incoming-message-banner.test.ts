import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import IncomingMessageBanner from "../src/components/IncomingMessageBanner.vue";

const event = {
  id: "inbox-message",
  conversationId: "chat-a",
  senderName: "小星",
  avatar: "星",
  content: "刚刚想到你。\n今天有什么开心的事？",
};

describe("收到主动消息的应用内横幅", () => {
  it("显示发送者与短预览，点击进入和关闭是独立操作", async () => {
    const view = mount(IncomingMessageBanner, { props: { event } });
    expect(view.get('[aria-label="新消息提醒"]').text()).toContain("小星");
    expect(view.get('[role="status"]').text()).toContain(
      "刚刚想到你。 今天有什么开心的事？",
    );
    await view.get('[aria-label="查看 小星 的新消息"]').trigger("click");
    expect(view.emitted("open")).toHaveLength(1);
    await view.get('[aria-label="关闭新消息提醒"]').trigger("click");
    expect(view.emitted("dismiss")).toHaveLength(1);
    expect(view.emitted("open")).toHaveLength(1);
    view.unmount();
  });

  it("没有提醒不渲染，正文按文字显示并限制预览长度", async () => {
    const view = mount(IncomingMessageBanner, { props: { event: null } });
    expect(view.find('[aria-label="新消息提醒"]').exists()).toBe(false);
    await view.setProps({
      event: {
        ...event,
        content: '<img src=x onerror="alert(1)">' + "长".repeat(300),
      },
    });
    expect(view.find("img").exists()).toBe(false);
    expect(view.get(".incoming-message-copy > span").text()).toHaveLength(240);
    view.unmount();
  });

  it("出现时不会自动抢走正在输入的焦点", () => {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    const view = mount(IncomingMessageBanner, {
      props: { event },
      attachTo: document.body,
    });
    expect(document.activeElement).toBe(input);
    view.unmount();
    input.remove();
  });
});
