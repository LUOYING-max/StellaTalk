import { appendMemoryText } from "./document";
import { localMemoryDate } from "./calendar";
import { estimateTokens } from "../network/context";

const blockPattern =
  /<!-- stellatalk:daily-memory:(\d{4}-\d{2}-\d{2}) -->\r?\n[\s\S]*?\r?\n<!-- \/stellatalk:daily-memory -->/g;
const headingPattern = /^### (\d{4}-\d{2}-\d{2}) · 相处记忆[\t ]*(?:\r?\n|$)/gm;
const manualHeading =
  /^#{1,3}[\t ]+(?:手写记忆|手动记忆|置顶记忆|长期记忆)[\t ]*\r?$/gm;

function blocks(memory: string) {
  const marked = [...memory.matchAll(blockPattern)].map((match) => ({
    date: match[1]!,
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
  // Editing uses ordinary Markdown. A saved date heading retains its archive
  // identity even after the internal delimiters have been removed by the editor.
  const headings = [...memory.matchAll(headingPattern)].filter(
    (match) =>
      !marked.some(
        (block) => match.index >= block.start && match.index < block.end,
      ),
  );
  const starts = [
    ...marked.map((block) => block.start),
    ...headings.map((match) => match.index),
    ...[...memory.matchAll(manualHeading)].map((match) => match.index),
  ];
  const unmarked = headings.map((match) => {
    const end = Math.min(
      ...starts.filter((start) => start > match.index),
      memory.length,
    );
    return {
      date: match[1]!,
      text: memory.slice(match.index, end).trimEnd(),
      start: match.index,
      end,
    };
  });
  return [...marked, ...unmarked].sort((a, b) => a.start - b.start);
}

/** User-facing Markdown keeps dates and content, without internal delimiters. */
export function memoryEditorText(memory: string): string {
  return memory
    .replace(/^<!-- stellatalk:daily-memory:\d{4}-\d{2}-\d{2} -->\r?\n/gm, "")
    .replace(/\r?\n<!-- \/stellatalk:daily-memory -->/g, "");
}

const ongoingMemory =
  /置顶|未完成|仍待|待办|还(?:没|未|要)|约好|约定|承诺|答应|说好|计划|打算|偏好|(?:最|一直|一向)(?:不)?喜欢|习惯|不吃|过敏/u;
const resolvedMemory = /已完成|已取消|已履行|约定作废|计划取消|不再需要/u;
const genericRecall = new Set([
  "之前",
  "上次",
  "那个",
  "这个",
  "什么",
  "记得",
  "事情",
  "今天",
  "我们",
  "你们",
  "自己",
  "喜欢",
  "还有",
  "提到",
  "时候",
  "一下",
]);
const recallTokenBudget = 1600;

/** Keep the saved archive intact and select the parts needed for this request. */
export function dailyMemoryForChat(
  memory: string,
  recentUserText: readonly string[],
  now: Date,
): { standing: string; recalled: string } {
  const archived = blocks(memory);
  if (!archived.length) return { standing: memory.trim(), recalled: "" };
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 4);
  const firstRecentDay = localMemoryDate(cutoff.getTime());
  const today = localMemoryDate(now.getTime());
  const stable: string[] = [];
  const older: { date: string; lines: string[] }[] = [];
  let cursor = 0;
  for (const block of archived) {
    const manual = memory.slice(cursor, block.start).trim();
    if (manual) stable.push(manual);
    cursor = block.end;
    const readable = memoryEditorText(block.text).trim();
    if (block.date >= firstRecentDay) {
      stable.push(readable);
      continue;
    }
    const lines = readable.split(/\r?\n/).slice(1);
    const ongoing = lines.filter(
      (line) => ongoingMemory.test(line) && !resolvedMemory.test(line),
    );
    if (ongoing.length)
      stable.push([`### ${block.date} · 相处记忆`, ...ongoing].join("\n"));
    const other = lines.filter(
      (line) => line.trim() && !ongoing.includes(line),
    );
    if (other.length) older.push({ date: block.date, lines: other });
  }
  const manualTail = memory.slice(cursor).trim();
  if (manualTail) stable.push(manualTail);
  if (!older.length || !recentUserText.length)
    return { standing: stable.join("\n\n"), recalled: "" };

  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter("zh", { granularity: "word" })
      : undefined;
  const terms = new Map<string, number>();
  recentUserText.slice(0, 3).forEach((text, index) => {
    const normalized = text.slice(0, 1200).normalize("NFKC").toLowerCase();
    const words = segmenter
      ? [...segmenter.segment(normalized)]
          .filter(({ isWordLike }) => isWordLike)
          .map(({ segment }) => segment)
      : (normalized.match(/[\p{L}\p{N}]+/gu) ?? []);
    for (const word of words) {
      if (word.length < 2 || genericRecall.has(word)) continue;
      terms.set(word, Math.max(terms.get(word) ?? 0, index === 0 ? 3 : 1));
    }
  });
  const latest = recentUserText[0]!.normalize("NFKC");
  const recalled: string[] = [];
  const citedDates = [
    ...latest.matchAll(/(?:(?:(\d{4})年)?(\d{1,2})月)?(\d{1,2})[日号]/gu),
  ];
  let remaining = recallTokenBudget;
  const matched = older
    .map(({ date, lines }) => {
      const [year, month, day] = date.split("-").map(Number);
      const namedDate =
        latest.includes(date) ||
        citedDates.some(
          ([, citedYear, citedMonth, citedDay]) =>
            Number(citedDay) === day &&
            (citedYear === undefined || Number(citedYear) === year) &&
            (citedMonth === undefined
              ? date.slice(0, 7) === today.slice(0, 7)
              : Number(citedMonth) === month),
        );
      const ranked = lines.map((line, index) => {
        const text = line.normalize("NFKC").toLowerCase();
        let score = 0;
        for (const [term, weight] of terms)
          if (text.includes(term)) score += weight * Math.min(term.length, 6);
        return { line, index, score };
      });
      return {
        date,
        score: namedDate
          ? Number.MAX_SAFE_INTEGER
          : Math.max(...ranked.map((line) => line.score)),
        lines: namedDate
          ? lines
          : ranked
              .filter((line) => line.score >= 4)
              .sort((a, b) => b.score - a.score)
              .slice(0, 6)
              .sort((a, b) => a.index - b.index)
              .map((line) => line.line),
      };
    })
    .filter((block) => block.lines.length)
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
  for (const { date, lines } of matched.slice(0, 2)) {
    const heading = `### ${date} · 相处记忆`;
    const selected: string[] = [];
    const overhead = estimateTokens(heading) + 2;
    let available = remaining - overhead;
    for (const line of lines) {
      const cost = estimateTokens(line) + 1;
      if (cost > available) continue;
      available -= cost;
      selected.push(line);
    }
    if (selected.length) {
      remaining = available;
      recalled.push([heading, ...selected].join("\n"));
    }
  }
  return { standing: stable.join("\n\n"), recalled: recalled.join("\n\n") };
}

export function hasDailyMemory(memory: string, date: string): boolean {
  return blocks(memory).some((block) => block.date === date);
}

export function appendDailyMemory(
  memory: string,
  date: string,
  summary: string,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("记忆日期无效。");
  if (!summary.trim() || hasDailyMemory(memory, date)) return memory;
  // Model output cannot introduce archive delimiters of its own.
  const content = summary.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!content) throw new Error("每日记忆内容为空，请重试。");
  return appendMemoryText(
    memory,
    `<!-- stellatalk:daily-memory:${date} -->\n### ${date} · 相处记忆\n${content}\n<!-- /stellatalk:daily-memory -->`,
  );
}

/** Preserve only archives added while an editor was open, including user edits. */
export function mergeDailyMemoryUpdates(
  original: string,
  edited: string,
  current: string,
): string {
  const existing = new Set(
    [...blocks(original), ...blocks(edited)].map((b) => b.date),
  );
  let result = edited;
  for (const block of blocks(current)) {
    if (existing.has(block.date)) continue;
    result = appendMemoryText(result, block.text);
    existing.add(block.date);
  }
  return result;
}
