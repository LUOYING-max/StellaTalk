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
  "以下时间信息由应用提供，仅作为内部参考，不属于用户发言或回复示例。普通聊天直接回应消息内容，不主动报日期、时间、星期、时区，也不要解释时间元数据；只有用户明确询问或当前任务确实需要时才自然使用相关时间。历史消息中的“今天/明天”等相对日期按该条发送时间理解，当前日期以本次请求时间为准。";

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
): string {
  if (!messages.length) return "";
  return [
    "【内部消息时间索引】",
    "按随后对话消息的顺序编号（不含系统消息）：",
    ...messages.map(
      (message, index) =>
        `${index + 1}. ${message.role} | ${message.sentAt || "发送时间未知"}`,
    ),
  ].join("\n");
}
