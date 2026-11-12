import { appendMemoryText } from "./document";

const blockPattern =
  /<!-- stellatalk:daily-memory:(\d{4}-\d{2}-\d{2}) -->\r?\n[\s\S]*?\r?\n<!-- \/stellatalk:daily-memory -->/g;
const headingPattern = /^### (\d{4}-\d{2}-\d{2}) · 相处记忆[\t ]*(?:\r?\n|$)/gm;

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
