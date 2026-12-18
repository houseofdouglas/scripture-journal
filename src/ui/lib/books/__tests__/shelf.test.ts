import { describe, it, expect } from "vitest";
import { shelfRows, shelfView } from "../shelf";
import { COPY, duplicateNotice, endOfBook } from "../copy";
import { importErrorMessage } from "../import-errors";
import { ApiError } from "../../api-client";
import type { BookIndexEntry } from "../types";

const book = (id: string, extra: Partial<BookIndexEntry> = {}): BookIndexEntry => ({
  bookId: id.repeat(64),
  title: `Book ${id}`,
  author: "Author",
  importedAt: "2026-12-01T00:00:00.000Z",
  totalWords: 100,
  ...extra,
});

describe("shelfView (FR 4)", () => {
  const base = { isLoading: false, isError: false };

  it("covers loading and error", () => {
    expect(shelfView({ ...base, isLoading: true, books: [], showHidden: false })).toBe("loading");
    expect(shelfView({ ...base, isError: true, books: [], showHidden: false })).toBe("error");
  });

  it("is empty when the index has no books", () => {
    expect(shelfView({ ...base, books: [], showHidden: false })).toBe("empty");
  });

  it("is allHidden when every book is hidden and Show hidden is off", () => {
    const books = [book("a", { hidden: true }), book("b", { hidden: true })];
    expect(shelfView({ ...base, books, showHidden: false })).toBe("allHidden");
  });

  it("is noHidden when Show hidden is on and nothing is hidden", () => {
    expect(shelfView({ ...base, books: [book("a")], showHidden: true })).toBe("noHidden");
  });

  it("lists books otherwise, reading a missing hidden flag as false", () => {
    expect(shelfView({ ...base, books: [book("a")], showHidden: false })).toBe("list");
    expect(shelfView({ ...base, books: [book("a", { hidden: true })], showHidden: true })).toBe("list");
  });
});

describe("shelfRows", () => {
  it("never mixes hidden and visible, newest import first", () => {
    const books = [
      book("a", { importedAt: "2026-01-01T00:00:00.000Z" }),
      book("b", { importedAt: "2026-03-01T00:00:00.000Z" }),
      book("c", { hidden: true }),
    ];
    expect(shelfRows(books, false).map((b) => b.title)).toEqual(["Book b", "Book a"]);
    expect(shelfRows(books, true).map((b) => b.title)).toEqual(["Book c"]);
  });
});

describe("exact copy", () => {
  it("matches the spec strings", () => {
    expect(COPY.emptyShelf).toBe("No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.");
    expect(COPY.allHidden).toBe("All your books are hidden. Turn on Show hidden to see them.");
    expect(COPY.loadFailed).toBe("Couldn't load your books.");
    expect(COPY.loadingBooks).toBe("Loading books…");
    expect(COPY.noHidden).toBe("No hidden books.");
    expect(endOfBook("Emma")).toBe("End of book. You finished Emma.");
  });

  it("has the four duplicate notices", () => {
    expect(duplicateNotice(false, true)).toBe("Already on the shelf. Opened where you left off.");
    expect(duplicateNotice(false, false)).toBe("Already on the shelf. Opened at the beginning.");
    expect(duplicateNotice(true, true)).toBe("Restored to your shelf. Opened where you left off.");
    expect(duplicateNotice(true, false)).toBe("Restored to your shelf. Opened at the beginning.");
  });

  it("never brands the feature as a third-party catalog", () => {
    expect(JSON.stringify(COPY)).not.toMatch(/gutenberg/i);
  });
});

describe("importErrorMessage (FR 13)", () => {
  const api = (status: number, error?: string) => new ApiError(status, error ? { error } : null);

  it("maps upload-step and network failures to the upload copy", () => {
    expect(importErrorMessage(new TypeError("Failed to fetch"), "import")).toBe(COPY.uploadFailed);
    expect(importErrorMessage(api(500), "upload")).toBe(COPY.uploadFailed);
  });

  it("maps import-step replies", () => {
    expect(importErrorMessage(api(422, "FILE_TOO_LARGE"), "import")).toBe(COPY.tooLarge);
    expect(importErrorMessage(api(422, "NOT_UTF8_TEXT"), "import")).toBe(COPY.notUtf8);
    expect(importErrorMessage(api(422, "NO_WORDS"), "import")).toBe(COPY.noWords);
    expect(importErrorMessage(api(422, "VALIDATION_ERROR"), "import")).toBe(COPY.fileNotFound);
    expect(importErrorMessage(api(409, "WRITE_CONFLICT"), "import")).toBe(COPY.writeConflict);
    expect(importErrorMessage(api(500, "IMPORT_FAILED"), "import")).toBe(COPY.addFailed);
  });
});
