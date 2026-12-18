import type { BookChapter, BookParagraph } from "./types";

export const MIN_WPM = 100;
export const MAX_WPM = 1000;
export const WPM_STEP = 50;
export const DEFAULT_WPM = 300;
export const SCENE_BREAK_MS = 1000;
export const MIN_WORDS_AT_A_TIME = 1;
export const MAX_WORDS_AT_A_TIME = 4;

const WORD_CHAR = /[\p{L}\p{N}]/u;
const CLOSERS = /["'”’»›)\]}]+$/u;

/** FR 22: a word is a whitespace-separated token with at least one letter or digit. */
export function isWordToken(token: string): boolean {
  return WORD_CHAR.test(token);
}

export function paragraphWords(text: string): string[] {
  return text.split(/\s+/).filter(isWordToken);
}

export function bookWords(paragraphs: readonly BookParagraph[]): string[] {
  const out: string[] = [];
  for (const p of paragraphs) for (const w of paragraphWords(p.text)) out.push(w);
  return out;
}

function stripClosers(word: string): string {
  return word.replace(CLOSERS, "");
}

/** FR 36: `. ! ? ; :` after ignoring closing quotes and brackets. */
export function endsWithLongPause(word: string): boolean {
  return /[.!?;:]$/.test(stripClosers(word));
}

/** FR 39: sentence ends are `. ! ?` (abbreviations count). */
export function endsSentence(word: string): boolean {
  return /[.!?]$/.test(stripClosers(word));
}

/** FR 36: `60000 / wpm × words`, doubled when the flash's last word ends a clause. */
export function holdMs(flashWords: readonly string[], wpm: number): number {
  if (flashWords.length === 0) return 0;
  const base = (60000 / wpm) * flashWords.length;
  return endsWithLongPause(flashWords[flashWords.length - 1]!) ? base * 2 : base;
}

/** FR 33: 0-based index of the focus character for a display of n characters. */
export function focusIndex(n: number): number {
  return Math.max(0, Math.floor(n / 2) - 1);
}

export interface FocusParts {
  before: string;
  focus: string;
  after: string;
}

export function splitFocus(text: string): FocusParts {
  const chars = Array.from(text);
  if (chars.length === 0) return { before: "", focus: "", after: "" };
  const i = focusIndex(chars.length);
  return {
    before: chars.slice(0, i).join(""),
    focus: chars[i] ?? "",
    after: chars.slice(i + 1).join(""),
  };
}

export function clampWpm(wpm: number): number {
  return Math.min(MAX_WPM, Math.max(MIN_WPM, Math.round(wpm)));
}

/** FR 39: first word of the current sentence, or of the previous one when already at a sentence start. */
export function backOneSentence(words: readonly string[], current: number): number {
  const startOf = (from: number): number => {
    let s = from;
    while (s > 0 && !endsSentence(words[s - 1]!)) s--;
    return s;
  };
  if (current <= 0) return 0;
  const start = startOf(current);
  if (start < current) return start;
  return startOf(current - 1);
}

function findLast<T>(items: readonly T[], pred: (item: T) => boolean): T | undefined {
  let lo = 0;
  let hi = items.length - 1;
  let found: T | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pred(items[mid]!)) {
      found = items[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export function paragraphOfWord(paragraphs: readonly BookParagraph[], wordIndex: number): BookParagraph {
  return findLast(paragraphs, (p) => p.firstWord <= wordIndex) ?? paragraphs[0]!;
}

export function chapterOfWord(chapters: readonly BookChapter[], wordIndex: number): BookChapter {
  return findLast(chapters, (c) => c.firstWord <= wordIndex) ?? chapters[0]!;
}

export interface ParagraphSegments {
  before: string;
  current: string;
  after: string;
}

/** Splits paragraph text around its `localWord`-th word so the pause view can mark it. */
export function segmentParagraph(text: string, localWord: number): ParagraphSegments {
  const re = /\S+/g;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (!isWordToken(m[0])) continue;
    if (count === localWord) {
      return {
        before: text.slice(0, m.index),
        current: m[0],
        after: text.slice(m.index + m[0].length),
      };
    }
    count++;
  }
  return { before: text, current: "", after: "" };
}

/** FR 52: a `paragraph` query value is honoured only when it is an integer inside the book. */
export function parseParagraphParam(value: string | null, paragraphCount: number): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n >= paragraphCount) return null;
  return n;
}
