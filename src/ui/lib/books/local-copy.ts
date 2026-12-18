import { DEFAULT_WPM, MAX_WORDS_AT_A_TIME, MIN_WORDS_AT_A_TIME, clampWpm } from "./rsvp";
import type { ReadingPosition } from "./types";

/** FR 51 — the device copy of the reader's place for one signed-in user and book. */
export interface LocalCopy {
  wordIndex: number;
  wpm: number;
  synced: boolean;
  /** `updatedAt` of the saved position this copy was built on; null if none existed. */
  basedOn: string | null;
}

const WORDS_KEY = "bookWordsAtATime";

function copyKey(userId: string, bookId: string): string {
  return `bookReading:${userId}:${bookId}`;
}

export function readLocalCopy(userId: string | undefined, bookId: string): LocalCopy | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(copyKey(userId, bookId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LocalCopy>;
    if (
      typeof v.wordIndex !== "number" ||
      !Number.isInteger(v.wordIndex) ||
      v.wordIndex < 0 ||
      typeof v.wpm !== "number" ||
      typeof v.synced !== "boolean" ||
      !(typeof v.basedOn === "string" || v.basedOn === null)
    ) {
      return null;
    }
    return { wordIndex: v.wordIndex, wpm: clampWpm(v.wpm), synced: v.synced, basedOn: v.basedOn };
  } catch {
    return null;
  }
}

export function writeLocalCopy(userId: string | undefined, bookId: string, copy: LocalCopy): void {
  if (!userId) return;
  try {
    localStorage.setItem(copyKey(userId, bookId), JSON.stringify(copy));
  } catch {
    // Storage full or blocked — the server save is still the source of truth.
  }
}

export function discardLocalCopy(userId: string | undefined, bookId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(copyKey(userId, bookId));
  } catch {
    // ignore
  }
}

export interface OpenState {
  wordIndex: number;
  wpm: number;
  /** Opened at an unsynced device copy; the save must be retried. */
  fromLocal: boolean;
  /** An older device copy that must be thrown away. */
  discardLocal: boolean;
}

/** FR 51: an older device copy never overwrites a newer saved position. */
export function resolveOpenState(
  saved: Pick<ReadingPosition, "wordIndex" | "wpm" | "updatedAt"> | null,
  local: LocalCopy | null,
  totalWords: number
): OpenState {
  const clamp = (i: number) => Math.min(Math.max(0, i), Math.max(0, totalWords - 1));
  if (local && !local.synced) {
    const builtOnCurrent = saved === null ? local.basedOn === null : saved.updatedAt === local.basedOn;
    if (builtOnCurrent) {
      return { wordIndex: clamp(local.wordIndex), wpm: local.wpm, fromLocal: true, discardLocal: false };
    }
    return savedState(saved, clamp, true);
  }
  return savedState(saved, clamp, false);
}

function savedState(
  saved: Pick<ReadingPosition, "wordIndex" | "wpm"> | null,
  clamp: (i: number) => number,
  discardLocal: boolean
): OpenState {
  return {
    wordIndex: saved ? clamp(saved.wordIndex) : 0,
    wpm: saved ? clampWpm(saved.wpm) : DEFAULT_WPM,
    fromLocal: false,
    discardLocal,
  };
}

/** FR 34: per device, never synced. */
export function readWordsAtATime(): number {
  try {
    const n = Number(localStorage.getItem(WORDS_KEY));
    if (Number.isInteger(n) && n >= MIN_WORDS_AT_A_TIME && n <= MAX_WORDS_AT_A_TIME) return n;
  } catch {
    // ignore
  }
  return MIN_WORDS_AT_A_TIME;
}

export function writeWordsAtATime(n: number): void {
  try {
    localStorage.setItem(WORDS_KEY, String(n));
  } catch {
    // ignore
  }
}

/** One-shot notices carried across a navigation or login redirect. */
export const NOTICE_KEY = "booksNotice";
export const IMPORT_PENDING_KEY = "bookImportPending";
