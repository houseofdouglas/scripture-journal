import { PutObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { BookMetaSchema, BookIndexSchema, ReadingPositionSchema } from "../types/book";
import type { Book, BookMeta, BookIndex, ReadingPosition } from "../types/book";
import { s3, getObject, putObject } from "./s3-client";
import { WriteConflictError } from "./errors";
import { env } from "../config/env";

// ── Key helpers ───────────────────────────────────────────────────────────────

export const BOOK_INDEX_KEY = "content/books/index.json";

export function bookKey(bookId: string): string {
  return `content/books/${bookId}.json`;
}

function readingPrefix(userId: string): string {
  return `users/${userId}/reading/`;
}

function readingKey(userId: string, bookId: string): string {
  return `${readingPrefix(userId)}${bookId}.json`;
}

// ── Book files (write-once, shared) ───────────────────────────────────────────

/**
 * Fetch the parts of a stored book needed for imports and position derivation.
 * Returns `null` if no book file exists for `bookId`.
 */
export async function getBookMeta(bookId: string): Promise<BookMeta | null> {
  const result = await getObject<unknown>(bookKey(bookId));
  if (!result) return null;
  return BookMetaSchema.parse(result.data);
}

/**
 * Write a new book with `If-None-Match: *` — a book file is never overwritten.
 * Returns `true` when this call created the file, `false` when it already
 * existed (412): content-addressed, so the existing bytes are identical.
 */
export async function putBook(book: Book): Promise<boolean> {
  try {
    await putObject(bookKey(book.bookId), book, { ifNoneMatch: "*" });
    return true;
  } catch (err: unknown) {
    if (isPreconditionFailed(err)) return false;
    throw err;
  }
}

// ── Book index (shared, mutable) ──────────────────────────────────────────────

const MAX_RETRIES = 3;
const BACKOFF_MS = [100, 200, 400] as const;

/**
 * Read-modify-write the shelf index with ETag-based optimistic concurrency
 * (up to 3 retries on 412, then `WriteConflictError`).
 *
 * `fn` returns the new index to write, or `next: null` when nothing needs
 * writing (idempotent hide/restore, unknown id). A missing index is presented
 * to `fn` as `{ books: [] }`.
 *
 * Written here rather than through `conditionalWrite` because the index must
 * carry `Cache-Control: no-store` (as the article index does) so browsers
 * never serve a stale shelf; `putObject` only applies that to other keys.
 */
export async function mutateBookIndex<R>(
  fn: (current: BookIndex) => { next: BookIndex | null; result: R }
): Promise<R> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const existing = await getObject<unknown>(BOOK_INDEX_KEY);
    const current: BookIndex = existing ? BookIndexSchema.parse(existing.data) : { books: [] };
    const { next, result } = fn(current);
    if (!next) return result;

    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: env.BUCKET_NAME,
          Key: BOOK_INDEX_KEY,
          Body: JSON.stringify(next),
          ContentType: "application/json",
          CacheControl: "no-store",
          ...(existing?.etag ? { IfMatch: existing.etag } : { IfNoneMatch: "*" }),
        })
      );
      return result;
    } catch (err: unknown) {
      if (!isPreconditionFailed(err)) throw err;
      if (attempt >= MAX_RETRIES) throw new WriteConflictError(BOOK_INDEX_KEY);
      await sleep(BACKOFF_MS[attempt]!);
    }
  }
  throw new WriteConflictError(BOOK_INDEX_KEY);
}

export type SetHiddenOutcome = "not_found" | "unchanged" | "changed";

/**
 * Set the `hidden` flag on the index entry for `bookId`. Never touches the
 * book file. Writes nothing when the entry is missing or already in that state.
 */
export async function setBookHidden(bookId: string, hidden: boolean): Promise<SetHiddenOutcome> {
  return mutateBookIndex<SetHiddenOutcome>((current) => {
    const i = current.books.findIndex((b) => b.bookId === bookId);
    if (i === -1) return { next: null, result: "not_found" };
    if (current.books[i]!.hidden === hidden) return { next: null, result: "unchanged" };
    const books = [...current.books];
    books[i] = { ...books[i]!, hidden };
    return { next: { books }, result: "changed" };
  });
}

// ── Reading positions (per user, API-served only) ─────────────────────────────

export async function getReadingPosition(
  userId: string,
  bookId: string
): Promise<ReadingPosition | null> {
  const result = await getObject<unknown>(readingKey(userId, bookId));
  if (!result) return null;
  return ReadingPositionSchema.parse(result.data);
}

/** Unconditional PUT — last write wins. `users/` keys are written `no-store`. */
export async function putReadingPosition(userId: string, position: ReadingPosition): Promise<void> {
  await putObject(readingKey(userId, position.bookId), position);
}

/** All of a user's saved positions. Unreadable or invalid objects are skipped. */
export async function listReadingPositions(userId: string): Promise<ReadingPosition[]> {
  const prefix = readingPrefix(userId);
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: env.BUCKET_NAME,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key?.endsWith(".json")) keys.push(obj.Key);
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  const positions: ReadingPosition[] = [];
  const CHUNK = 10;
  for (let i = 0; i < keys.length; i += CHUNK) {
    const chunk = await Promise.all(
      keys.slice(i, i + CHUNK).map(async (key) => {
        const result = await getObject<unknown>(key);
        if (!result) return null;
        const parsed = ReadingPositionSchema.safeParse(result.data);
        return parsed.success ? parsed.data : null;
      })
    );
    for (const p of chunk) if (p) positions.push(p);
  }
  return positions;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function isPreconditionFailed(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  return (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 412;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
