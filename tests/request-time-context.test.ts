import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMessageTimeContext,
  buildConversationTimeAwareness,
  buildTimeContext,
} from "../src/core/network/time-context";

const guidance =
  "这是应用提供的内部时间参照，用于理解今天、昨天、明天等相对时间，不是用户要求报时。";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("请求日期时间上下文", () => {
  it("跨年按用户当地日历给出昨天今天明天，并按时段问候", () => {
    const awareness = buildConversationTimeAwareness(
      [],
      new Date("2026-12-31T16:15:00Z"),
      "Asia/Shanghai",
    );
    expect(awareness).toContain("用户当地时段：凌晨");
    expect(awareness).toContain(
      "昨天 2026-12-31；今天 2027-01-01；明天 2027-01-02",
    );
    expect(awareness).toContain("没有可用的用户发言时间");
  });

  it("真实消息间隔区分久别重聊和本轮即时发言", () => {
    const now = Date.parse("2026-11-09T12:00:00Z");
    const awareness = buildConversationTimeAwareness(
      [
        { senderType: "user", createdAt: now - 3 * 86400000 - 3600000 },
        { senderType: "assistant", createdAt: now - 3 * 86400000 },
        { senderType: "user", createdAt: now - 30000 },
      ],
      new Date(now),
      "Asia/Shanghai",
    );
    expect(awareness).toContain("用户当地时段：晚上");
    expect(awareness).toContain("最近用户发言距当前请求：不到 1 分钟");
    expect(awareness).toContain("两次用户发言相隔：3 天");
    expect(awareness).toContain("上一条用户发言时间：2026-11-06");
    expect(awareness).toContain(
      "本轮用户发言距此前对话消息：2 天 23 小时 59 分钟",
    );
  });

  it("夏令时切换日使用日历日期，不把24小时当作同一个当地日期", () => {
    const awareness = buildConversationTimeAwareness(
      [],
      new Date("2026-03-08T07:30:00Z"),
      "America/New_York",
    );
    expect(awareness).toContain(
      "昨天 2026-03-07；今天 2026-03-08；明天 2026-03-09",
    );
    const future = buildConversationTimeAwareness(
      [{ senderType: "user", createdAt: Date.parse("2026-11-10T00:00:00Z") }],
      new Date("2026-11-09T00:00:00Z"),
      "UTC",
    );
    expect(future).toContain("时间先后异常，不能判断间隔");
    expect(future).not.toContain("-1 天");
  });
  it("消息发送时间保留原始时刻及该时刻的时区偏移", () => {
    expect(
      buildMessageTimeContext(
        Date.parse("2026-10-28T16:05:06Z"),
        "Asia/Shanghai",
      ),
    ).toBe("2026-10-29 00:05:06 星期四；Asia/Shanghai（UTC+08:00）");
    expect(
      buildMessageTimeContext(
        Date.parse("2026-03-08T06:59:59Z"),
        "America/New_York",
      ),
    ).toContain("2026-03-08 01:59:59 星期日；America/New_York（UTC-05:00）");
    expect(
      buildMessageTimeContext(
        Date.parse("2026-03-08T07:00:00Z"),
        "America/New_York",
      ),
    ).toContain("2026-03-08 03:00:00 星期日；America/New_York（UTC-04:00）");
  });

  it.each([NaN, Infinity, -Infinity, 1e20])(
    "无效消息时间不捏造发送日期：%s",
    (timestamp) => expect(buildMessageTimeContext(timestamp)).toBe(""),
  );

  it("上海跨 UTC 日期后给出当地日期、星期与偏移", () => {
    expect(
      buildTimeContext(new Date("2026-10-28T16:05:06.789Z"), "Asia/Shanghai"),
    ).toBe(
      "当前日期和时间：2026-10-29 00:05:06 星期四\n" +
        "时区：Asia/Shanghai（UTC+08:00）\n" +
        guidance,
    );
  });

  it("UTC 午夜使用 00 点，零偏移保留双位分钟", () => {
    expect(buildTimeContext(new Date("2026-10-28T00:00:00Z"), "UTC")).toBe(
      "当前日期和时间：2026-10-28 00:00:00 星期三\n" +
        "时区：UTC（UTC+00:00）\n" +
        guidance,
    );
  });

  it.each([
    ["2026-03-08T06:59:59Z", "2026-03-08 01:59:59 星期日", "UTC-05:00"],
    ["2026-03-08T07:00:00Z", "2026-03-08 03:00:00 星期日", "UTC-04:00"],
    ["2026-11-01T05:30:00Z", "2026-11-01 01:30:00 星期日", "UTC-04:00"],
    ["2026-11-01T06:30:00Z", "2026-11-01 01:30:00 星期日", "UTC-05:00"],
  ])("纽约夏令时按该时刻计算偏移：%s", (instant, local, offset) => {
    expect(buildTimeContext(new Date(instant), "America/New_York")).toBe(
      `当前日期和时间：${local}\n时区：America/New_York（${offset}）\n${guidance}`,
    );
  });

  it.each([
    ["Asia/Kolkata", "2026-10-29 02:15:03 星期四", "UTC+05:30"],
    ["Asia/Kathmandu", "2026-10-29 02:30:03 星期四", "UTC+05:45"],
  ])("保留非整小时时区的分钟：%s", (zone, local, offset) => {
    expect(buildTimeContext(new Date("2026-10-28T20:45:03Z"), zone)).toBe(
      `当前日期和时间：${local}\n时区：${zone}（${offset}）\n${guidance}`,
    );
  });

  it("无效时区安全退回 UTC，不沿用错误标签", () => {
    expect(
      buildTimeContext(new Date("2026-10-28T23:59:59Z"), "Mars/Olympus"),
    ).toBe(
      "当前日期和时间：2026-10-28 23:59:59 星期三\n" +
        "时区：UTC（UTC+00:00）\n" +
        guidance,
    );
  });

  it("省略时刻时读取每次调用的设备时间，而非启动时间", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T23:59:59Z"));
    expect(buildTimeContext(undefined, "UTC")).toContain(
      "当前日期和时间：2026-10-28 23:59:59 星期三",
    );
    vi.setSystemTime(new Date("2026-10-29T00:00:01Z"));
    expect(buildTimeContext(undefined, "UTC")).toContain(
      "当前日期和时间：2026-10-29 00:00:01 星期四",
    );
  });

  it("默认使用设备声明的 IANA 时区", () => {
    const now = new Date("2026-10-28T16:05:06Z");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(buildTimeContext(now)).toBe(buildTimeContext(now, zone));
  });

  it("设备时区读取失败时回退 UTC", () => {
    vi.spyOn(
      Intl.DateTimeFormat.prototype,
      "resolvedOptions",
    ).mockImplementation(() => {
      throw new Error("设备不提供时区");
    });
    expect(buildTimeContext(new Date("2026-10-28T16:05:06Z"))).toContain(
      "时区：UTC（UTC+00:00）",
    );
  });
});
