export const REPLY_SPEEDS = ["slow", "natural", "fast"] as const;
export type ReplySpeed = (typeof REPLY_SPEEDS)[number];
export const DEFAULT_REPLY_SPEED: ReplySpeed = "natural";

/** A complete sentence is sent as a bubble, with time to read and type between sends. */
export function replyBubbleDelay(
  html: string,
  speed: ReplySpeed = DEFAULT_REPLY_SPEED,
  first = false,
): number {
  const length = Array.from(
    html
      .replace(/<[^>]*>/g, "")
      .replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, "字")
      .trim(),
  ).length;
  const natural = first
    ? Math.min(1_800, 700 + length * 20)
    : Math.min(4_500, 1_500 + length * 35);
  return Math.round(
    natural * ({ slow: 1.5, natural: 1, fast: 0.5 }[speed] ?? 1),
  );
}

export function isCompleteReplyBubble(html: string): boolean {
  const text = html.replace(/<[^>]*>/g, "").trim();
  return /[。！？!?；;.…][)\]}）】》〉」』”’"']*$/.test(text);
}
