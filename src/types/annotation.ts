import { z } from "zod";

// ── Shared ────────────────────────────────────────────────────────────────────

export const ContentTypeSchema = z.enum(["scripture", "article", "book"]);
export type ContentType = z.infer<typeof ContentTypeSchema>;

/**
 * Book file key. `bookId` is the SHA-256 of the cleaned book text: 64 lowercase hex characters.
 * Notes store this key as `contentRef` and the paragraph's 0-based `index` as `blockId`.
 */
export const BOOK_CONTENT_REF_PATTERN = /^content\/books\/([a-f0-9]{64})\.json$/;

export const BOOK_CONTENT_REF_MESSAGE =
  "contentRef must be content/books/<bookId>.json where bookId is 64 lowercase hex";

export const BOOK_BLOCK_ID_MESSAGE = "blockId must be the 0-based paragraph index";

/** Returns the book id when `contentRef` is `content/books/<bookId>.json`, otherwise null. */
export function bookIdFromContentRef(contentRef: string): string | null {
  return BOOK_CONTENT_REF_PATTERN.exec(contentRef)?.[1] ?? null;
}

/**
 * Field errors for a book note. Empty for scripture and article — those rules are unchanged.
 * A book `blockId` is the 0-based paragraph index across the whole book.
 */
export function bookNoteFieldErrors(
  contentType: ContentType,
  contentRef: string,
  blockId: number
): Record<string, string> {
  if (contentType !== "book") return {};
  const fields: Record<string, string> = {};
  if (bookIdFromContentRef(contentRef) === null) {
    fields.contentRef = BOOK_CONTENT_REF_MESSAGE;
  }
  if (!Number.isInteger(blockId) || blockId < 0) {
    fields.blockId = BOOK_BLOCK_ID_MESSAGE;
  }
  return fields;
}

// ── Annotation ────────────────────────────────────────────────────────────────

export const AnnotationSchema = z.object({
  blockId: z.number().int().min(0), // verse number (1-indexed, scripture) or paragraph index (0-indexed, article or book)
  text: z.string().min(1),
  createdAt: z.string().datetime(), // ISO 8601, server-assigned
});
export type Annotation = z.infer<typeof AnnotationSchema>;

// ── JournalEntry ──────────────────────────────────────────────────────────────

/**
 * S3 key: users/<userId>/entries/<entryId>.json
 * entryId = `${date}_${sha256(contentRef).slice(0, 16)}`
 * Append-only — annotations[] grows on every POST /entries/annotate.
 */
export const JournalEntrySchema = z.object({
  entryId: z.string().min(1),
  userId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // client-supplied local date
  contentRef: z.string().min(1),
  contentTitle: z.string().min(1),
  contentType: ContentTypeSchema,
  projectId: z.string().min(1).default("personal"), // defaults for backwards compat
  annotations: z.array(AnnotationSchema),
  updatedAt: z.string().datetime(),
});
export type JournalEntry = z.infer<typeof JournalEntrySchema>;

// ── UserIndex ─────────────────────────────────────────────────────────────────

export const UserIndexEntrySchema = z.object({
  entryId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contentRef: z.string().min(1),
  contentTitle: z.string().min(1),
  contentType: ContentTypeSchema,
  projectId: z.string().min(1).default("personal"), // defaults for backwards compat
  snippet: z.string().max(200), // text of the first annotation, truncated to 200 chars
  noteCount: z.number().int().min(1),
});
export type UserIndexEntry = z.infer<typeof UserIndexEntrySchema>;

/**
 * S3 key: users/<userId>/index.json
 * entries[] ordered newest-first.
 * Updated on every successful annotation save.
 */
export const UserIndexSchema = z.object({
  entries: z.array(UserIndexEntrySchema),
});
export type UserIndex = z.infer<typeof UserIndexSchema>;

// ── API request / response schemas ───────────────────────────────────────────

export const AnnotateRequestSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // client's local date
    contentRef: z.string().min(1), // validated server-side against known prefixes
    contentTitle: z.string().min(1),
    contentType: ContentTypeSchema,
    projectId: z.string().min(1).default("personal"),
    blockId: z.number().int().min(0), // book: 0-based paragraph index across the whole book
    text: z.string().min(1).refine((s) => s.trim().length > 0, {
      message: "Annotation text must contain at least one non-whitespace character",
    }),
  })
  .superRefine((value, ctx) => {
    const fields = bookNoteFieldErrors(value.contentType, value.contentRef, value.blockId);
    for (const [key, message] of Object.entries(fields)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });
    }
  });
export type AnnotateRequest = z.infer<typeof AnnotateRequestSchema>;

export const AnnotateResponseSchema = z.object({
  entryId: z.string().min(1),
  annotation: AnnotationSchema,
  noteCount: z.number().int().min(1),
});
export type AnnotateResponse = z.infer<typeof AnnotateResponseSchema>;
