const WEEKDAYS = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

function formatTime(now: Date, timeZone?: string) {
  if (!Number.isFinite(now.getTime())) throw new RangeError("无效的请求时间");
  let zone = timeZone;
  if (!zone) {
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      zone = "UTC";
    }
  }
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    numberingSystem: "latn",
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      ...options,
      timeZone: zone,
    });
  } catch {
    zone = "UTC";
    formatter = new Intl.DateTimeFormat("en-CA", {
      ...options,
      timeZone: zone,
    });
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  // Derive the offset at this instant, including DST and fractional-hour zones.
  const civil = new Date(0);
  civil.setUTCFullYear(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
  );
  civil.setUTCHours(
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
    0,
  );
  const offsetMinutes = Math.round(
    (civil.getTime() - Math.floor(now.getTime() / 1000) * 1000) / 60000,
  );
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `UTC${offsetMinutes < 0 ? "-" : "+"}${String(Math.floor(absoluteOffset / 60)).padStart(2, "0")}:${String(absoluteOffset % 60).padStart(2, "0")}`;
  return {
    dateTime: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${WEEKDAYS[civil.getUTCDay()]}`,
    zone: `${zone}（${offset}）`,
    civil,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
  };
}

/** Fresh request metadata, kept out of the user's visible/persisted message. */
export function buildTimeContext(now = new Date(), timeZone?: string): string {
  const time = formatTime(now, timeZone);
  return [
    `当前日期和时间：${time.dateTime}`,
    `时区：${time.zone}`,
    "这是应用提供的内部时间参照，用于理解今天、昨天、明天等相对时间，不是用户要求报时。",
  ].join("\n");
}

export const MESSAGE_TIME_GUIDANCE =
  "以下时间信息由应用提供，仅作为内部参考，不属于用户发言或回复示例。普通聊天直接回应消息内容，不主动报日期、时间、星期、时区，也不要解释时间元数据；只有用户明确询问或当前任务确实需要时才自然使用相关时间。历史消息中的“今天/明天”等相对日期按该条发送时间理解，当前日期以本次请求时间为准。问候与建议要符合用户当地当前时段，深夜不要说早上好。跨午夜、跨月或跨年时重新计算相对日期；久别重聊不要把旧话当作刚才发生。历史中计划做的事不代表已经发生，不要凭过去提到睡觉、工作就断言用户现在正在做。用户明确询问时间时直接按当前内部时间回答；时间参照不能证明实时新闻、天气或用户的现实活动。";

function elapsed(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0)
    return "时间先后异常，不能判断间隔";
  if (milliseconds < 60000) return "不到 1 分钟";
  const minutes = Math.floor(milliseconds / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return [
    days ? `${days} 天` : "",
    hours ? `${hours} 小时` : "",
    minutes % 60 ? `${minutes % 60} 分钟` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Calendar anchors and real gaps prevent old plans from being treated as a live exchange. */
export function buildConversationTimeAwareness(
  messages: { senderType: string; createdAt: number }[],
  now = new Date(),
  timeZone?: string,
): string {
  const time = formatTime(now, timeZone);
  const period =
    time.hour < 6
      ? "凌晨"
      : time.hour < 9
        ? "早晨"
        : time.hour < 12
          ? "上午"
          : time.hour < 14
            ? "中午"
            : time.hour < 18
              ? "下午"
              : time.hour < 23
                ? "晚上"
                : "深夜";
  const calendar = (delta: number) => {
    const date = new Date(time.civil);
    date.setUTCDate(date.getUTCDate() + delta);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  };
  const lines = [
    "【内部时间感知】",
    `用户当地时段：${period}`,
    `按本次请求的当地日期：昨天 ${calendar(-1)}；今天 ${time.date}；明天 ${calendar(1)}`,
  ];
  const valid = messages.filter(
    (message) =>
      Number.isFinite(message.createdAt) &&
      Number.isFinite(new Date(message.createdAt).getTime()) &&
      message.createdAt > 0,
  );
  const users = valid.filter((message) => message.senderType === "user");
  const latest = users.at(-1);
  const previous = users.at(-2);
  if (latest) {
    lines.push(
      `最近用户发言时间：${buildMessageTimeContext(latest.createdAt, timeZone)}`,
    );
    lines.push(
      `最近用户发言距当前请求：${elapsed(now.getTime() - latest.createdAt)}`,
    );
  }
  if (latest && previous) {
    lines.push(
      `上一条用户发言时间：${buildMessageTimeContext(previous.createdAt, timeZone)}`,
    );
    lines.push(
      `两次用户发言相隔：${elapsed(latest.createdAt - previous.createdAt)}`,
    );
  }
  if (latest) {
    const prior = valid.slice(0, valid.lastIndexOf(latest)).at(-1);
    if (prior)
      lines.push(
        `本轮用户发言距此前对话消息：${elapsed(latest.createdAt - prior.createdAt)}`,
      );
  }
  if (!latest)
    lines.push("没有可用的用户发言时间，不推断用户刚刚说过话或正在做什么。");
  return lines.join("\n");
}

/** Send timestamps as context only; never add them to the saved bubble body. */
export function buildMessageTimeContext(
  createdAt: number,
  timeZone?: string,
): string {
  const date = new Date(createdAt);
  if (!Number.isFinite(createdAt) || !Number.isFinite(date.getTime()))
    return "";
  const time = formatTime(date, timeZone);
  return `${time.dateTime}；${time.zone}`;
}

/** Positions refer only to the final ordinary messages, after history trimming. */
export function buildMessageTimeIndex(
  messages: { role: "user" | "assistant"; sentAt: string }[],
  inline = false,
): string {
  if (!messages.length) return "";
  return [
    "【内部消息时间索引】",
    inline
      ? "按本轮对话消息的原始顺序编号（不含系统消息与应用资料）："
      : "按随后对话消息的顺序编号（不含系统消息）：",
    ...messages.map(
      (message, index) =>
        `${index + 1}. ${message.role} | ${message.sentAt || "发送时间未知"}`,
    ),
  ].join("\n");
}
