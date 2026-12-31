export function localMemoryDate(timestamp = Date.now()): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Calendar arithmetic respects the device time zone and 23/25-hour days. */
export function memoryDayBounds(key: string): {
  start: number;
  end: number;
  next: string;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) throw new Error("记忆日期无效。");
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  if (localMemoryDate(date.getTime()) !== key)
    throw new Error("记忆日期无效。");
  const start = date.getTime();
  date.setDate(date.getDate() + 1);
  return { start, end: date.getTime(), next: localMemoryDate(date.getTime()) };
}

export function memoryTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
