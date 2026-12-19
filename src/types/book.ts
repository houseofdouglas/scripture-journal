import { z } from "zod";

// ── Constants ─────────────────────────────────────────────────────────────────

/** Maximum accepted size of an uploaded book file: 5 MiB. */
export const MAX_BOOK_BYTES = 5_242_880;

/** Maximum length (characters) of a book or chapter title and of an author. */
export const MAX_BOOK_TEXT_CHARS = 200;

/** Matches `tmp/books/<uuid>.txt` — the only keys the book import endpoint accepts. */
export const TMP_BOOK_KEY_PATTERN =
  /^tmp\/books\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.txt$/;

/** Build the tmp S3 key for a freshly generated upload UUID. */
export function buildBookTmpKey(uuid: string): string {
  return `tmp/books/${uuid}.txt`;
}

// ── Shared ────────────────────────────────────────────────────────────────────

/** SHA-256 of the cleaned book text, 64 lowercase hex characters. */
export const BookIdSchema = z.string().regex(/^[0-9a-f]{64}$/, "Must be 64 lowercase hex characters");

// ── Book (content/books/<bookId>.json — immutable, shared) ────────────────────

export const BookChapterSchema = z.object({
  index: z.number().int().min(0),
  title: z.string().min(1).max(MAX_BOOK_TEXT_CHARS),
  firstWord: z.number().int().min(0),
  firstParagraph: z.number().int().min(0),
});
export type BookChapter = z.infer<typeof BookChapterSchema>;

export const BookParagraphSchema = z.object({
  index: z.number().int().min(0),
  text: z.string().min(1),
  firstWord: z.number().int().min(0),
  wordCount: z.number().int().min(1),
  sceneBreakBefore: z.literal(true).optional(),
});
export type BookParagraph = z.infer<typeof BookParagraphSchema>;

export const BookSchema = z.object({
  bookId: BookIdSchema,
  title: z.string().min(1).max(MAX_BOOK_TEXT_CHARS),
  author: z.string().min(1).max(MAX_BOOK_TEXT_CHARS),
  importedAt: z.string().datetime(),
  scope: z.literal("shared"),
  totalWords: z.number().int().min(1),
  chapters: z.array(BookChapterSchema).min(1),
  paragraphs: z.array(BookParagraphSchema).min(1),
});
export type Book = z.infer<typeof BookSchema>;

/**
 * The parts of a stored book the API needs for imports (duplicate responses)
 * and position derivation. Parsing only these keeps a 5 MiB book cheap to
 * read on every position save (zod ignores the large `paragraphs` array).
 */
export const BookMetaSchema = z.object({
  bookId: BookIdSchema,
  title: z.string(),
  author: z.string(),
  importedAt: z.string(),
  totalWords: z.number().int().min(1),
  chapters: z.array(z.object({ firstWord: z.number().int().min(0) })).min(1),
});
export type BookMeta = z.infer<typeof BookMetaSchema>;

// ── BookIndex (content/books/index.json — shared, mutable) ────────────────────

export const BookIndexEntrySchema = z.object({
  bookId: BookIdSchema,
  title: z.string().min(1).max(MAX_BOOK_TEXT_CHARS),
  author: z.string().min(1).max(MAX_BOOK_TEXT_CHARS),
  importedAt: z.string().datetime(),
  totalWords: z.number().int().min(1),
  hidden: z.boolean().default(false), // a missing value is read as false
});
export type BookIndexEntry = z.infer<typeof BookIndexEntrySchema>;

export const BookIndexSchema = z.object({
  books: z.array(BookIndexEntrySchema),
});
export type BookIndex = z.infer<typeof BookIndexSchema>;

// ── ReadingPosition (users/<userId>/reading/<bookId>.json — per user) ─────────

export const ReadingPositionSchema = z.object({
  bookId: BookIdSchema,
  wordIndex: z.number().int().min(0),
  chapter: z.number().int().min(0),
  wpm: z.number().int().min(100).max(1000),
  finished: z.boolean(),
  updatedAt: z.string().datetime(),
});
export type ReadingPosition = z.infer<typeof ReadingPositionSchema>;

// ── Requests ──────────────────────────────────────────────────────────────────

export const ImportBookRequestSchema = z.object({
  key: z.string().regex(TMP_BOOK_KEY_PATTERN, "Invalid upload key"),
  fileName: z.string().min(1, "File name is required").max(255, "File name is too long"),
});
export type ImportBookRequest = z.infer<typeof ImportBookRequestSchema>;

const intField = (label: string): z.ZodNumber =>
  z.number({ required_error: `${label} is required`, invalid_type_error: `${label} must be an integer` }).int(`${label} must be an integer`);

export const SavePositionRequestSchema = z.object({
  wordIndex: intField("wordIndex").min(0, "wordIndex must be at least 0"),
  wpm: intField("wpm").min(100, "wpm must be between 100 and 1000").max(1000, "wpm must be between 100 and 1000"),
  wordsInFlash: intField("wordsInFlash")
    .min(1, "wordsInFlash must be between 1 and 4")
    .max(4, "wordsInFlash must be between 1 and 4"),
});
export type SavePositionRequest = z.infer<typeof SavePositionRequestSchema>;

// ── Responses ─────────────────────────────────────────────────────────────────

export type ImportBookResponse =
  | {
      status: "IMPORTED";
      bookId: string;
      title: string;
      author: string;
      totalWords: number;
      chapterCount: number;
    }
  | {
      status: "DUPLICATE";
      bookId: string;
      title: string;
      author: string;
      restored: boolean;
      hasSavedPosition: boolean;
    };
