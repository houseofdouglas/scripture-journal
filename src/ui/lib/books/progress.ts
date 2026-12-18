import { COPY } from "./copy";

/** FR 2. `totalWords` comes from the index entry or the book. */
export function progressLabel(
  position: { wordIndex: number; finished: boolean } | null | undefined,
  totalWords: number
): string {
  if (!position) return COPY.notStarted;
  if (position.finished) return COPY.finished;
  const n = Math.min(99, Math.max(1, Math.floor((100 * position.wordIndex) / Math.max(1, totalWords))));
  return `${n}% read`;
}
