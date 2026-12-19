import { describe, it, expect } from "vitest";
import {
  AnnotateRequestSchema,
  JournalEntrySchema,
  UserIndexSchema,
  bookNoteFieldErrors,
} from "../annotation";

const BOOK_ID = "c".repeat(64);
const BOOK_REF = `content/books/${BOOK_ID}.json`;

const ENTRY = {
  entryId: "2026-12-18_abcd",
  userId: "00000000-0000-4000-8000-000000000000",
  date: "2026-12-18",
  contentRef: BOOK_REF,
  contentTitle: "Emma",
  contentType: "book" as const,
  projectId: "personal",
  annotations: [{ blockId: 0, text: "Note", createdAt: "2026-12-18T00:00:00.000Z" }],
  updatedAt: "2026-12-18T00:00:00.000Z",
};

describe("book content type", () => {
  it("parses a stored book journal entry and index row", () => {
    expect(JournalEntrySchema.parse(ENTRY).contentType).toBe("book");
    expect(
      UserIndexSchema.parse({
        entries: [
          {
            entryId: ENTRY.entryId,
            date: ENTRY.date,
            contentRef: BOOK_REF,
            contentTitle: "Emma",
            contentType: "book",
            projectId: "personal",
            snippet: "Note",
            noteCount: 1,
          },
        ],
      }).entries[0]?.contentType
    ).toBe("book");
  });

  it("accepts a book annotate request with a book key and paragraph index 0", () => {
    const parsed = AnnotateRequestSchema.parse({
      date: "2026-12-18",
      contentRef: BOOK_REF,
      contentTitle: "Emma",
      contentType: "book",
      blockId: 0,
      text: "A note",
    });
    expect(parsed.contentType).toBe("book");
    expect(parsed.projectId).toBe("personal");
  });

  it("rejects a book annotate request whose contentRef is not a book key", () => {
    const result = AnnotateRequestSchema.safeParse({
      date: "2026-12-18",
      contentRef: `content/articles/${"a".repeat(64)}.json`,
      contentTitle: "Emma",
      contentType: "book",
      blockId: 0,
      text: "A note",
    });
    expect(result.success).toBe(false);
  });

  it("does not apply the book contentRef rule to scripture or article", () => {
    expect(bookNoteFieldErrors("scripture", "content/scripture/book-of-mormon/alma/32.json", 5)).toEqual({});
    expect(bookNoteFieldErrors("article", "content/articles/abc.json", 0)).toEqual({});
    expect(bookNoteFieldErrors("book", BOOK_REF, 3)).toEqual({});
  });

  it("still parses a scripture annotate request", () => {
    const parsed = AnnotateRequestSchema.parse({
      date: "2026-04-22",
      contentRef: "content/scripture/book-of-mormon/alma/32.json",
      contentTitle: "Alma 32",
      contentType: "scripture",
      blockId: 5,
      text: "Great verse.",
    });
    expect(parsed.contentType).toBe("scripture");
  });
});
