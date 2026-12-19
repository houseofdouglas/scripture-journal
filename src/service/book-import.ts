import crypto from "crypto";
import { log } from "../lib/log";
import {
  BookSchema,
  MAX_BOOK_BYTES,
  MAX_BOOK_TEXT_CHARS,
} from "../types/book";
import type {
  Book,
  BookChapter,
  BookIndexEntry,
  BookMeta,
  BookParagraph,
  ImportBookRequest,
  ImportBookResponse,
} from "../types/book";
import { getBookMeta, putBook, mutateBookIndex, getReadingPosition } from "../repository/book";
import { invalidateBookIndex } from "../repository/book-cache";
import { headTmpObject, readTmpObject, deleteTmpObject } from "../repository/book-tmp-upload";
import { WriteConflictError } from "../repository/errors";
import { ValidationError } from "./errors";

// ── Errors and messages ───────────────────────────────────────────────────────

export const FILE_TOO_LARGE_MESSAGE =
  "That file is larger than 5 MiB. Choose a smaller plain-text book.";
export const NOT_UTF8_MESSAGE =
  "That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.";
export const NO_WORDS_MESSAGE = "That file has no readable words after the license text was removed.";
export const UPLOAD_NOT_FOUND_MESSAGE = "The uploaded file was not found. Choose the file again.";
export const IMPORT_FAILED_MESSAGE = "Couldn't add the book. Try importing the same file again.";

export type BookImportErrorCode = "FILE_TOO_LARGE" | "NOT_UTF8_TEXT" | "NO_WORDS" | "IMPORT_FAILED";

/** A specific, user-presentable import rejection (422) or an import failure (500). */
export class BookImportError extends Error {
  readonly code: BookImportErrorCode;

  constructor(code: BookImportErrorCode, message: string) {
    super(message);
    this.name = "BookImportError";
    this.code = code;
  }
}

// ── Parser ────────────────────────────────────────────────────────────────────

export interface ParsedBook {
  bookId: string;
  title: string;
  author: string;
  totalWords: number;
  chapters: BookChapter[];
  paragraphs: BookParagraph[];
}

const WORD_CHAR = /[\p{L}\p{N}]/u;
const MIN_JOINABLE_LINE_CHARS = 50;
const ROMAN = /^(?=[MDCLXVI])M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/i;
const CHAPTER_HEADING = /^CHAPTER\s+(\d+|[A-Za-z]+)(?:\s*[.:\-–—].*)?$/i;
const SCENE_BREAK = /^\*(?:\s+\*){2,}$/;

/** Cut to at most `max` characters without splitting a surrogate pair. */
function truncate(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("").trimEnd();
}

/** FR 17: trim, collapse internal whitespace, cut to 200 characters. */
function normalizeField(value: string): string {
  return truncate(value.replace(/\s+/g, " ").trim(), MAX_BOOK_TEXT_CHARS);
}

/** Value of the first `<label>` line, with indented continuation lines joined by one space. */
function headerField(lines: readonly string[], label: string): string {
  const i = lines.findIndex((l) => l.startsWith(label));
  if (i === -1) return "";
  let value = lines[i]!.slice(label.length);
  for (let j = i + 1; j < lines.length; j++) {
    const next = lines[j]!;
    if (next.trim() === "" || !/^\s/.test(next)) break;
    value += ` ${next.trim()}`;
  }
  return normalizeField(value);
}

function titleFromFileName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]*$/, "");
  return normalizeField(withoutExt) || "Untitled";
}

function isChapterHeading(trimmed: string): boolean {
  const m = CHAPTER_HEADING.exec(trimmed);
  if (!m) return false;
  const num = m[1]!;
  return /^\d+$/.test(num) || ROMAN.test(num);
}

type Segment =
  | { kind: "text"; lines: string[] }
  | { kind: "chapter"; title: string }
  | { kind: "scene" };

/**
 * Split cleaned lines into text runs, chapter headings and scene breaks.
 * Blank lines, illustration markers, headings and scene breaks all end the
 * text run before them (FR 23, 26, 27).
 */
function segment(lines: readonly string[]): Segment[] {
  const segments: Segment[] = [];
  let current: string[] = [];
  const flush = (): void => {
    if (current.length > 0) segments.push({ kind: "text", lines: current });
    current = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed === "") {
      flush();
      continue;
    }

    if (trimmed.toLowerCase().startsWith("[illustration")) {
      // Closes on this line or a later line of the same block of text lines.
      let end = -1;
      for (let j = i; j < lines.length && lines[j]!.trim() !== ""; j++) {
        if (lines[j]!.trim().endsWith("]")) {
          end = j;
          break;
        }
      }
      if (end !== -1) {
        flush();
        i = end;
        continue;
      }
      // No closing "]": ordinary text.
    }

    if (isChapterHeading(trimmed)) {
      flush();
      segments.push({ kind: "chapter", title: truncate(trimmed, MAX_BOOK_TEXT_CHARS) });
      continue;
    }
    if (SCENE_BREAK.test(trimmed)) {
      flush();
      segments.push({ kind: "scene" });
      continue;
    }
    current.push(line);
  }
  flush();
  return segments;
}

/** FR 23: drop a line break between two non-indented lines when the first is ≥ 50 chars. */
function joinLines(lines: readonly string[]): string {
  let text = lines[0]!;
  for (let k = 1; k < lines.length; k++) {
    const prev = lines[k - 1]!;
    const line = lines[k]!;
    const wrapped = !/^\s/.test(prev) && !/^\s/.test(line) && prev.length >= MIN_JOINABLE_LINE_CHARS;
    text += (wrapped ? " " : "\n") + line;
  }
  return text;
}

/** FR 25: remove emphasis underscores at the start or end of a word, even beside punctuation. */
function stripEmphasis(text: string): string {
  return text.replace(/\S+/g, (token) =>
    token
      .replace(/^([^\p{L}\p{N}_]*)_+(?=[\p{L}\p{N}])/u, "$1")
      .replace(/(?<=[\p{L}\p{N}])_+([^\p{L}\p{N}_]*)$/u, "$1")
  );
}

function countWords(text: string): number {
  let count = 0;
  for (const token of text.match(/\S+/g) ?? []) {
    if (WORD_CHAR.test(token)) count++;
  }
  return count;
}

/**
 * Parse the text of a Plain Text UTF-8 book (spec FR 14–27).
 * Throws `BookImportError("NO_WORDS")` when nothing readable remains.
 */
export function parseBook(rawText: string, fileName: string): ParsedBook {
  const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n|\r/g, "\n");
  const fileLines = normalized.split("\n");

  // FR 14: Gutenberg-style header/footer.
  const startIdx = fileLines.findIndex((l) => {
    const t = l.trim();
    return t.startsWith("*** START OF") && t.endsWith("***");
  });
  let bodyLines: string[];
  let title = "";
  let author = "";
  if (startIdx !== -1) {
    const footerIdx = fileLines.findIndex((l, i) => i > startIdx && l.trim().startsWith("*** END OF"));
    bodyLines = fileLines.slice(startIdx + 1, footerIdx === -1 ? undefined : footerIdx);
    const header = fileLines.slice(0, startIdx);
    title = headerField(header, "Title:");
    author = headerField(header, "Author:");
  } else {
    bodyLines = fileLines;
  }
  if (!title) title = titleFromFileName(fileName);
  if (!author) author = "Unknown";

  // FR 18: cleaned text and identity.
  const lines = bodyLines.map((l) => l.trimEnd());
  let first = 0;
  while (first < lines.length && lines[first] === "") first++;
  let last = lines.length;
  while (last > first && lines[last - 1] === "") last--;
  const cleanLines = lines.slice(first, last);
  const bookId = crypto.createHash("sha256").update(cleanLines.join("\n"), "utf8").digest("hex");

  // FR 22–27: paragraphs and chapters.
  const paragraphs: BookParagraph[] = [];
  const headingChapters: Array<{ title: string; firstWord: number; firstParagraph: number }> = [];
  let totalWords = 0;
  let pendingHeading: string | null = null;
  let pendingScene = false;

  for (const seg of segment(cleanLines)) {
    if (seg.kind === "chapter") {
      pendingHeading = seg.title;
    } else if (seg.kind === "scene") {
      pendingScene = true;
    } else {
      const text = stripEmphasis(joinLines(seg.lines));
      const wordCount = countWords(text);
      if (wordCount === 0) continue; // a paragraph with no words is dropped
      if (pendingHeading !== null) {
        headingChapters.push({
          title: pendingHeading,
          firstWord: totalWords,
          firstParagraph: paragraphs.length,
        });
        pendingHeading = null;
      }
      paragraphs.push({
        index: paragraphs.length,
        text,
        firstWord: totalWords,
        wordCount,
        // A scene break at the very start of the book has no effect.
        ...(pendingScene && paragraphs.length > 0 ? { sceneBreakBefore: true as const } : {}),
      });
      pendingScene = false;
      totalWords += wordCount;
    }
  }

  if (totalWords === 0) throw new BookImportError("NO_WORDS", NO_WORDS_MESSAGE);

  const chapterSeeds =
    headingChapters.length === 0
      ? [{ title, firstWord: 0, firstParagraph: 0 }]
      : headingChapters[0]!.firstWord > 0
        ? [{ title: "Opening", firstWord: 0, firstParagraph: 0 }, ...headingChapters]
        : headingChapters;
  const chapters: BookChapter[] = chapterSeeds.map((c, index) => ({ index, ...c }));

  return { bookId, title, author, totalWords, chapters, paragraphs };
}

// ── Upload validation ─────────────────────────────────────────────────────────

/**
 * Decode uploaded bytes as UTF-8 text. Rejects invalid UTF-8, NUL bytes and
 * UTF-16 (by BOM, or via the NUL bytes it contains). A leading UTF-8 BOM is
 * accepted and removed.
 */
export function decodeBookBytes(bytes: Uint8Array): string {
  const reject = (): never => {
    throw new BookImportError("NOT_UTF8_TEXT", NOT_UTF8_MESSAGE);
  };
  if (bytes.length >= 2) {
    const [a, b] = [bytes[0]!, bytes[1]!];
    if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) reject();
  }
  if (bytes.includes(0)) reject();
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.replace(/^\uFEFF/, "");
  } catch {
    return reject();
  }
}

// ── Import ────────────────────────────────────────────────────────────────────

/**
 * Parse, validate, content-address and store the book uploaded at `key`.
 * The temporary object is deleted on every outcome (best effort). File bytes
 * and text are never logged.
 */
export async function importBook(
  userId: string,
  request: ImportBookRequest
): Promise<ImportBookResponse> {
  try {
    return await runImport(userId, request);
  } finally {
    await deleteTmpObject(request.key);
  }
}

async function runImport(userId: string, request: ImportBookRequest): Promise<ImportBookResponse> {
  const size = await headTmpObject(request.key);
  if (size === null) {
    throw new ValidationError({ key: UPLOAD_NOT_FOUND_MESSAGE });
  }
  if (size > MAX_BOOK_BYTES) {
    throw new BookImportError("FILE_TOO_LARGE", FILE_TOO_LARGE_MESSAGE);
  }

  const bytes = await readTmpObject(request.key);
  if (bytes.length > MAX_BOOK_BYTES) {
    throw new BookImportError("FILE_TOO_LARGE", FILE_TOO_LARGE_MESSAGE);
  }
  const parsed = parseBook(decodeBookBytes(bytes), request.fileName);

  const existing = await getBookMeta(parsed.bookId);
  if (existing) return duplicate(userId, existing);

  const book: Book = {
    bookId: parsed.bookId,
    title: parsed.title,
    author: parsed.author,
    importedAt: new Date().toISOString(),
    scope: "shared",
    totalWords: parsed.totalWords,
    chapters: parsed.chapters,
    paragraphs: parsed.paragraphs,
  };
  const valid = BookSchema.safeParse(book);
  if (!valid.success) {
    log.error("imported book failed schema validation", {
      bookId: book.bookId,
      issues: valid.error.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
    throw new BookImportError("IMPORT_FAILED", IMPORT_FAILED_MESSAGE);
  }

  const created = await putBook(book);
  if (!created) {
    // Lost a race with another import of the same text: the book is already there.
    const winner = await getBookMeta(book.bookId);
    if (winner) return duplicate(userId, winner);
    throw new BookImportError("IMPORT_FAILED", IMPORT_FAILED_MESSAGE);
  }

  try {
    await putOnShelf(toIndexEntry(book));
  } catch (err) {
    if (err instanceof WriteConflictError) throw err;
    log.error("book written but shelf index update failed (data inconsistency)", {
      bookId: book.bookId,
      error: err instanceof Error ? err.name : "unknown",
    });
    throw new BookImportError("IMPORT_FAILED", IMPORT_FAILED_MESSAGE);
  }
  await refreshShelfCache();

  log.info("book imported", {
    bookId: book.bookId,
    totalWords: book.totalWords,
    chapterCount: book.chapters.length,
  });
  return {
    status: "IMPORTED",
    bookId: book.bookId,
    title: book.title,
    author: book.author,
    totalWords: book.totalWords,
    chapterCount: book.chapters.length,
  };
}

/** FR 19: the book file exists — make sure it is on the shelf, restoring it if hidden. */
async function duplicate(userId: string, existing: BookMeta): Promise<ImportBookResponse> {
  const { restored, changed } = await putOnShelf({
    bookId: existing.bookId,
    title: existing.title,
    author: existing.author,
    importedAt: existing.importedAt,
    totalWords: existing.totalWords,
    hidden: false,
  });
  if (changed) await refreshShelfCache();
  const hasSavedPosition = (await getReadingPosition(userId, existing.bookId)) !== null;
  return {
    status: "DUPLICATE",
    bookId: existing.bookId,
    title: existing.title,
    author: existing.author,
    restored,
    hasSavedPosition,
  };
}

function toIndexEntry(book: Book): BookIndexEntry {
  return {
    bookId: book.bookId,
    title: book.title,
    author: book.author,
    importedAt: book.importedAt,
    totalWords: book.totalWords,
    hidden: false,
  };
}

/**
 * Add `entry` to the shelf index when absent (newest first) or un-hide it when
 * present and hidden. Idempotent; writes nothing when already visible.
 */
async function putOnShelf(
  entry: BookIndexEntry
): Promise<{ restored: boolean; changed: boolean }> {
  return mutateBookIndex<{ restored: boolean; changed: boolean }>((current) => {
    const i = current.books.findIndex((b) => b.bookId === entry.bookId);
    if (i === -1) {
      return { next: { books: [entry, ...current.books] }, result: { restored: false, changed: true } };
    }
    if (!current.books[i]!.hidden) {
      return { next: null, result: { restored: false, changed: false } };
    }
    const books = [...current.books];
    books[i] = { ...books[i]!, hidden: false };
    return { next: { books }, result: { restored: true, changed: true } };
  });
}

/** Best effort: the book and index are already stored, so a failed invalidation must not fail the import. */
export async function refreshShelfCache(): Promise<void> {
  try {
    await invalidateBookIndex(crypto.randomUUID());
  } catch (err) {
    log.warn("book index cache invalidation failed", {
      error: err instanceof Error ? err.name : "unknown",
    });
  }
}
