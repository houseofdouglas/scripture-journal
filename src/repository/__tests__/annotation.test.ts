import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../conditional-write", () => ({
  conditionalWrite: vi.fn(
    async (_key: string, transform: (current: null) => unknown) => transform(null)
  ),
}));

import { appendAnnotation } from "../annotation";
import { conditionalWrite } from "../conditional-write";
import { InvalidNoteError } from "../errors";

const mockWrite = vi.mocked(conditionalWrite);

const USER_ID = "00000000-0000-4000-8000-000000000123";
const BOOK_ID = "ab".repeat(32);
const BOOK_REF = `content/books/${BOOK_ID}.json`;

const ANNOTATION = {
  blockId: 0,
  text: "A note",
  createdAt: "2026-12-18T15:00:00.000Z",
};

function meta(overrides: Record<string, unknown> = {}) {
  return {
    contentRef: BOOK_REF,
    contentTitle: "Emma",
    contentType: "book" as const,
    projectId: "personal",
    date: "2026-12-18",
    ...overrides,
  };
}

describe("appendAnnotation book notes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuses a book note whose contentRef is not a book key", async () => {
    await expect(
      appendAnnotation(USER_ID, "2026-12-18_abc", ANNOTATION, meta({ contentRef: "content/articles/abc.json" }))
    ).rejects.toBeInstanceOf(InvalidNoteError);
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("refuses a book note whose blockId is not a 0-based paragraph index", async () => {
    await expect(
      appendAnnotation(USER_ID, "2026-12-18_abc", { ...ANNOTATION, blockId: -1 }, meta())
    ).rejects.toBeInstanceOf(InvalidNoteError);
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("writes a book note with a book key and paragraph index", async () => {
    const result = await appendAnnotation(
      USER_ID,
      "2026-12-18_abc",
      { ...ANNOTATION, blockId: 2 },
      meta()
    );

    expect(result.entry.contentType).toBe("book");
    expect(result.entry.contentRef).toBe(BOOK_REF);
    expect(result.entry.annotations[0]?.blockId).toBe(2);
    expect(mockWrite).toHaveBeenCalled();
  });

  it("still writes scripture and article notes", async () => {
    const scripture = await appendAnnotation(
      USER_ID,
      "2026-12-18_s",
      { ...ANNOTATION, blockId: 5 },
      meta({
        contentType: "scripture",
        contentRef: "content/scripture/book-of-mormon/alma/32.json",
        contentTitle: "Alma 32",
      })
    );
    const article = await appendAnnotation(
      USER_ID,
      "2026-12-18_a",
      ANNOTATION,
      meta({
        contentType: "article",
        contentRef: "content/articles/abc.json",
        contentTitle: "A talk",
      })
    );

    expect(scripture.entry.contentType).toBe("scripture");
    expect(article.entry.contentType).toBe("article");
  });
});
