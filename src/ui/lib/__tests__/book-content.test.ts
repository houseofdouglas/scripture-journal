import { describe, it, expect } from "vitest";
import { bookParagraphPath, bookReaderPath, titleFromBookJson } from "../book-content";

const BOOK_ID = "a".repeat(64);
const BOOK_REF = `content/books/${BOOK_ID}.json`;

describe("book content paths", () => {
  it("builds the reader path and the paragraph link from a book key", () => {
    expect(bookReaderPath(BOOK_REF)).toBe(`/books/${BOOK_ID}`);
    expect(bookParagraphPath(BOOK_REF, 0)).toBe(`/books/${BOOK_ID}?paragraph=0`);
    expect(bookParagraphPath(BOOK_REF, 4)).toBe(`/books/${BOOK_ID}?paragraph=4`);
  });

  it("returns null for a contentRef that is not a book key", () => {
    expect(bookReaderPath(`content/articles/${BOOK_ID}.json`)).toBeNull();
    expect(bookReaderPath(`content/books/${"A".repeat(64)}.json`)).toBeNull();
    expect(bookParagraphPath("content/scripture/book-of-mormon/alma/32.json", 1)).toBeNull();
  });
});

describe("titleFromBookJson", () => {
  it("reads a non-empty title", () => {
    expect(titleFromBookJson({ title: "Emma" })).toBe("Emma");
    expect(titleFromBookJson({ title: "  Emma  " })).toBe("Emma");
  });

  it("returns null when the title is missing", () => {
    expect(titleFromBookJson(null)).toBeNull();
    expect(titleFromBookJson({})).toBeNull();
    expect(titleFromBookJson({ title: "" })).toBeNull();
    expect(titleFromBookJson({ title: "   " })).toBeNull();
    expect(titleFromBookJson({ title: 3 })).toBeNull();
  });
});
