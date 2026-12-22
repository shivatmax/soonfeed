import twitter from "twitter-text";

export const X_LIMIT = 280;
/* twitter-text is from 2020 and counts newer emoji as 4; X's rules page says every emoji is 2 (soonfeed/xcount.py agrees). */
const EMOJI = /\p{RI}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F|\p{Extended_Pictographic}(?=\p{EMod}|\u200D))\p{EMod}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{EMod}?)*/gu;

/** Characters as X counts them: links 23, emoji and CJK 2. */
export const xCount = (text: string) => twitter.parseTweet(text.normalize("NFC").replace(EMOJI, "👍")).weightedLength;

/** How many leading characters of `text` fit in the limit; text.length when all of it does. */
export function xFits(text: string, limit = X_LIMIT): number {
  if (xCount(text) <= limit) return text.length;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (xCount(text.slice(0, mid)) <= limit) lo = mid; else hi = mid - 1;
  }
  return lo;
}
