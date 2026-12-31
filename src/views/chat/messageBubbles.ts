import type MarkdownIt from "markdown-it";

type Token = ReturnType<MarkdownIt["parse"]>[number];
type Style = { open: Token; close?: Token };
type InlinePart = {
  tokens: Token[];
  styles: Style[];
  start: number;
  end: number;
  text: boolean;
};

function cloneToken(token: Token, patch: Partial<Token>): Token {
  return Object.assign(
    Object.create(Object.getPrototypeOf(token)) as Token,
    token,
    patch,
  );
}

const terminal = /[。！？!?；;]/;
const trailing = /[。！？!?；;.…)\]}）】》〉」』”’"']/;
const abbreviation =
  /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No|e\.g|i\.e|a\.m|p\.m)\.$/i;

function endsSentence(text: string, index: number) {
  const char = text[index]!;
  if (terminal.test(char)) return true;
  if (char === "…") return true;
  if (char !== ".") return false;
  if (text[index + 1] === ".") return true;
  // A period inside a number, version or word is not a sentence boundary.
  if (
    /[\p{L}\p{N}]/u.test(text[index + 1] || "") &&
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(
      text[index + 1] || "",
    )
  )
    return false;
  const prefix = text.slice(0, index + 1);
  return !abbreviation.test(prefix) && !/\b(?:[A-Za-z]\.)+$/.test(prefix);
}

function sentenceRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  const finish = (end: number) => {
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end > start) ranges.push([start, end]);
  };
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "\n") {
      finish(index);
      start = index + 1;
    } else if (endsSentence(text, index)) {
      // Keep repeated punctuation and closing quotation marks in the same bubble.
      while (index + 1 < text.length && trailing.test(text[index + 1]!))
        index++;
      finish(index + 1);
      start = index + 1;
    }
  }
  finish(text.length);
  return ranges;
}

function paragraphParts(tokens: Token[]) {
  const parts: InlinePart[] = [];
  const styles: Style[] = [];
  let text = "";
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === "link_open") {
      let end = index + 1;
      while (end < tokens.length && tokens[end]!.type !== "link_close") end++;
      // Links are atomic, including punctuation in their visible labels/URLs.
      parts.push({
        tokens: tokens.slice(index, end + 1),
        styles: [...styles],
        start: text.length,
        end: text.length + 1,
        text: false,
      });
      text += "\uFFFC";
      index = end;
    } else if (token.nesting === 1) {
      styles.push({ open: token });
    } else if (token.nesting === -1) {
      const style = styles.pop();
      if (style) style.close = token;
    } else {
      const content =
        token.type === "text"
          ? token.content
          : token.type === "softbreak" || token.type === "hardbreak"
            ? "\n"
            : "\uFFFC";
      if (!content) continue;
      parts.push({
        tokens: [token],
        styles: [...styles],
        start: text.length,
        end: text.length + content.length,
        text: token.type === "text",
      });
      text += content;
    }
  }
  return { parts, text };
}

function paragraphSlices(tokens: Token[]): Token[][] {
  const { parts, text } = paragraphParts(tokens);
  return sentenceRanges(text).map(([start, end]) => {
    const selected: Token[] = [];
    let active: Style[] = [];
    for (const part of parts) {
      if (part.end <= start || part.start >= end) continue;
      let common = 0;
      while (common < active.length && active[common] === part.styles[common])
        common++;
      for (const style of active.slice(common).reverse()) {
        if (style.close) selected.push(style.close);
      }
      for (const style of part.styles.slice(common)) selected.push(style.open);
      active = part.styles;
      if (part.text) {
        selected.push(
          cloneToken(part.tokens[0]!, {
            content: part.tokens[0]!.content.slice(
              Math.max(0, start - part.start),
              Math.min(part.end, end) - part.start,
            ),
          }),
        );
      } else selected.push(...part.tokens);
    }
    for (const style of [...active].reverse()) {
      if (style.close) selected.push(style.close);
    }
    return selected;
  });
}

/** Render sentence bubbles without changing stored messages or reparsing Markdown fragments. */
export function renderMessageBubbles(
  markdown: MarkdownIt,
  content: string,
  splitSentences = true,
): string[] {
  const environment = {};
  const tokens = markdown.parse(content, environment);
  const bubbles: string[] = [];
  let richBlocks: Token[] = [];
  const render = (block: Token[]) =>
    markdown.renderer.render(block, markdown.options, environment);
  if (!splitSentences) return tokens.length ? [render(tokens)] : [];
  const flushRichBlocks = () => {
    if (richBlocks.length) bubbles.push(render(richBlocks));
    richBlocks = [];
  };
  for (let index = 0; index < tokens.length;) {
    const start = index++;
    let depth = tokens[start]!.nesting;
    while (depth > 0 && index < tokens.length)
      depth += tokens[index++]!.nesting;
    const block = tokens.slice(start, index);
    if (
      block.length === 3 &&
      block[0]!.type === "paragraph_open" &&
      block[1]!.children
    ) {
      flushRichBlocks();
      for (const children of paragraphSlices(block[1]!.children)) {
        bubbles.push(
          render([block[0]!, cloneToken(block[1]!, { children }), block[2]!]),
        );
      }
    } else richBlocks.push(...block);
  }
  flushRichBlocks();
  return bubbles;
}
