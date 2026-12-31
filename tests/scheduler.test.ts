import { describe, expect, it } from "vitest";
import { localDateTimeToUtc, nextOccurrence } from "../src/core/scheduler";

describe("页面调度日历和夏令时", () => {
  it("按用户 IANA 时区计算每天的本地时刻", () => {
    const result = nextOccurrence(
      {
        scheduleType: "daily",
        localTime: "08:00",
        weekdays: [],
        timezone: "Asia/Shanghai",
        nextRunAt: 0,
      },
      Date.parse("2026-10-21T00:01:00Z"),
    );
    expect(new Date(result).toISOString()).toBe("2026-10-22T00:00:00.000Z");
  });

  it("每周只选择约定星期，且不重复当前已执行时点", () => {
    const result = nextOccurrence(
      {
        scheduleType: "weekly",
        localTime: "08:00",
        weekdays: [1],
        timezone: "Asia/Shanghai",
        nextRunAt: 0,
      },
      Date.parse("2026-10-19T00:00:00Z"),
    );
    expect(new Date(result).toISOString()).toBe("2026-10-26T00:00:00.000Z");
  });

  it("纽约春季不存在的 02:30 顺延为 03:30", () => {
    expect(
      new Date(
        localDateTimeToUtc("2026-03-08T02:30", "America/New_York"),
      ).toISOString(),
    ).toBe("2026-03-08T07:30:00.000Z");
  });

  it("纽约秋季重复 01:30 仅取第一次并推进到次日", () => {
    const first = localDateTimeToUtc("2026-11-01T01:30", "America/New_York");
    expect(new Date(first).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(
      new Date(
        nextOccurrence(
          {
            scheduleType: "daily",
            localTime: "01:30",
            weekdays: [],
            timezone: "America/New_York",
            nextRunAt: 0,
          },
          first,
        ),
      ).toISOString(),
    ).toBe("2026-11-02T06:30:00.000Z");
  });

  it("一次性使用明确时点；无效时区和日期被拒绝", () => {
    expect(
      nextOccurrence({
        scheduleType: "once",
        localTime: "08:00",
        weekdays: [],
        timezone: "Asia/Shanghai",
        nextRunAt: 1234,
      }),
    ).toBe(1234);
    expect(() =>
      localDateTimeToUtc("2026-02-30T08:00", "Asia/Shanghai"),
    ).toThrow();
    expect(() =>
      localDateTimeToUtc("2026-10-21T08:00", "Invalid/Zone"),
    ).toThrow();
  });
});
