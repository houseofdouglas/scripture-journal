import type { BookMeta, ReadingPosition, SavePositionRequest } from "../types/book";
import {
  getBookMeta,
  getReadingPosition,
  listReadingPositions,
  putReadingPosition,
  setBookHidden,
} from "../repository/book";
import { refreshShelfCache } from "./book-import";
import { ValidationError } from "./errors";

/** The user's saved position for a book, or `null` when there is none. */
export async function getPosition(userId: string, bookId: string): Promise<ReadingPosition | null> {
  return getReadingPosition(userId, bookId);
}

/** All of the user's saved positions (feeds shelf progress). */
export async function listPositions(userId: string): Promise<ReadingPosition[]> {
  return listReadingPositions(userId);
}

/** 0-based index of the chapter containing `wordIndex`. */
export function chapterForWord(book: Pick<BookMeta, "chapters">, wordIndex: number): number {
  let chapter = 0;
  for (let i = 0; i < book.chapters.length; i++) {
    if (book.chapters[i]!.firstWord <= wordIndex) chapter = i;
    else break;
  }
  return chapter;
}

/**
 * Save (replace) the user's position. `chapter` and `finished` are derived
 * here, never taken from the client. Returns `null` when no such book exists.
 * Throws `ValidationError` naming `wordIndex` when it is outside the book.
 */
export async function savePosition(
  userId: string,
  bookId: string,
  request: SavePositionRequest
): Promise<ReadingPosition | null> {
  const book = await getBookMeta(bookId);
  if (!book) return null;

  if (request.wordIndex >= book.totalWords) {
    throw new ValidationError({
      wordIndex: `wordIndex must be between 0 and ${book.totalWords - 1}`,
    });
  }

  const position: ReadingPosition = {
    bookId,
    wordIndex: request.wordIndex,
    chapter: chapterForWord(book, request.wordIndex),
    wpm: request.wpm,
    finished: request.wordIndex + request.wordsInFlash >= book.totalWords,
    updatedAt: new Date().toISOString(),
  };
  await putReadingPosition(userId, position);
  return position;
}

/**
 * Set the shared `hidden` flag on the shelf index entry. Idempotent. Never
 * rewrites the book file. Returns `null` when the id is not in the index.
 */
export async function setHidden(
  bookId: string,
  hidden: boolean
): Promise<{ bookId: string; hidden: boolean } | null> {
  const outcome = await setBookHidden(bookId, hidden);
  if (outcome === "not_found") return null;
  if (outcome === "changed") await refreshShelfCache();
  return { bookId, hidden };
}
