import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "vue";
import { mount, type VueWrapper } from "@vue/test-utils";
import MessageBubbles from "../src/views/chat/MessageBubbles.vue";
import { replyBubbleDelay } from "../src/core/network/reply-pacing";

let wrapper: VueWrapper | undefined;
function bubbles(content: string[], animate = true, streaming = false) {
  wrapper = mount(MessageBubbles, {
    props: { bubbles: content, animate, streaming },
    slots: {
      default: ({ html, index }: { html: string; index: number }) =>
        h("div", {
          class: "message-content",
          "data-bubble-index": index,
          innerHTML: html,
        }),
    },
  });
  return wrapper;
}
const contents = () =>
  wrapper!.findAll(".message-content").map((bubble) => bubble.text());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
});

describe("真人式消息气泡节奏", () => {
  it("首条稍作停顿，短句约两秒衔接且待展示状态在最后一条结束", async () => {
    const view = bubbles(["第一句。", "第二句。", "第三句。"]);
    expect(contents()).toEqual([]);
    expect(view.emitted("pending")).toEqual([[true]]);
    await vi.advanceTimersByTimeAsync(779);
    expect(contents()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(contents()).toEqual(["第一句。"]);
    await vi.advanceTimersByTimeAsync(1_639);
    expect(contents()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(contents()).toEqual(["第一句。", "第二句。"]);
    await vi.advanceTimersByTimeAsync(1_640);
    expect(contents()).toEqual(["第一句。", "第二句。", "第三句。"]);
    expect(view.emitted("reveal")).toHaveLength(3);
    expect(view.emitted("pending")).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("历史消息立即完整显示", () => {
    bubbles(["第一句。", "第二句。", "第三句。"], false);
    expect(contents()).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("长回复在一个气泡中继续输出，未完成的标点不阻塞展示", async () => {
    const first = "这是长回复".repeat(24);
    const view = bubbles([first], true, true);
    await view.setProps({ continuous: true });
    await vi.advanceTimersByTimeAsync(1_800);
    expect(contents()).toEqual([first]);
    await view.setProps({ bubbles: [first + "，接着说下去"] });
    expect(contents()).toEqual([first + "，接着说下去"]);
    expect(view.emitted("reveal")).toHaveLength(1);
  });
  it("流式半句先显示输入状态，完整句子才进入播放且流更新不重置已过停顿", async () => {
    const view = bubbles(["还没写完"], true, true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(contents()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    await view.setProps({ bubbles: ["第一句。", "第二"] });
    await vi.advanceTimersByTimeAsync(780);
    expect(contents()).toEqual(["第一句。"]);
    await vi.advanceTimersByTimeAsync(1_000);
    await view.setProps({ bubbles: ["第一句。", "第二句。"] });
    await vi.advanceTimersByTimeAsync(639);
    expect(contents()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(contents()).toEqual(["第一句。", "第二句。"]);
  });
  it("生成结束后继续发送尚未出现的气泡，末尾无标点也会完整展示", async () => {
    const view = bubbles(["第一句。", "末尾无标点"], true, true);
    await vi.advanceTimersByTimeAsync(780);
    await view.setProps({ animate: false, streaming: false });
    expect(contents()).toEqual(["第一句。"]);
    await vi.advanceTimersByTimeAsync(1_675);
    expect(contents()).toEqual(["第一句。", "末尾无标点"]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([1, 24, 80, 2000])(
    "下一句长度%d决定停顿，最长4.5秒",
    async (length) => {
      const next = "字".repeat(length);
      bubbles(["首句。", next]);
      await vi.advanceTimersByTimeAsync(
        replyBubbleDelay("首句。", "natural", true),
      );
      const delay = Math.min(4_500, 1_500 + length * 35);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(contents()).toEqual(["首句。"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(contents()).toEqual(["首句。", next]);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("更改速度只调整未展示内容，不重复已出现的气泡", async () => {
    const view = bubbles(["第一句。", "第二句。"]);
    await vi.advanceTimersByTimeAsync(780);
    await vi.advanceTimersByTimeAsync(500);
    await view.setProps({ speed: "fast" });
    await vi.advanceTimersByTimeAsync(319);
    expect(contents()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(contents()).toEqual(["第一句。", "第二句。"]);
    expect(view.emitted("reveal")).toHaveLength(2);
    expect(replyBubbleDelay("第二句。", "slow")).toBe(2_460);
    expect(replyBubbleDelay("第二句。", "fast")).toBe(820);
  });
  it("重新生成清空旧计时器，第一条也重新等待", async () => {
    const view = bubbles(["旧句。", "旧末句。"]);
    await vi.advanceTimersByTimeAsync(500);
    await view.setProps({ bubbles: [] });
    expect(contents()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    await view.setProps({ bubbles: ["新句。", "新末句。"] });
    await vi.advanceTimersByTimeAsync(759);
    expect(contents()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(contents()).toEqual(["新句。"]);
  });
  it("停止立即保留已生成全文，清除播放计时器并释放等待", async () => {
    const view = bubbles(["第一句。", "第二句。", "第三句。"]);
    await vi.advanceTimersByTimeAsync(780);
    await view.setProps({ stopped: true });
    expect(contents()).toEqual(["第一句。", "第二句。", "第三句。"]);
    expect(vi.getTimerCount()).toBe(0);
    expect(view.emitted("pending")).toEqual([[true], [false]]);
    const reveals = view.emitted("reveal")!.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(view.emitted("reveal")).toHaveLength(reveals);
  });
  it("组件卸载取消播放，不向下一会话发送延迟事件", async () => {
    const view = bubbles(["第一句。", "第二句。"]);
    const reveals = view.emitted("reveal")?.length ?? 0;
    view.unmount();
    wrapper = undefined;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(view.emitted("reveal")?.length ?? 0).toBe(reveals);
  });
});
