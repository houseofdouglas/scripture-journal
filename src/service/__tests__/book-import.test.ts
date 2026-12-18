import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";
import { InMemoryS3, s3Error } from "../../__tests__/in-memory-s3";
import {
  parseBook,
  decodeBookBytes,
  importBook,
  BookImportError,
  FILE_TOO_LARGE_MESSAGE,
  NOT_UTF8_MESSAGE,
  NO_WORDS_MESSAGE,
  UPLOAD_NOT_FOUND_MESSAGE,
} from "../book-import";
import { ValidationError } from "../errors";
import { WriteConflictError } from "../../repository/errors";
import type { Book, BookIndex } from "../../types/book";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const GUTENBERG_HEADER = `The Project Gutenberg eBook of Sample Tale

This eBook is for the use of anyone anywhere. Copyright (C) 1900 Somebody.
You may copy it, give it away or re-use it under the terms of the license.

Title: A Sample Tale

Author: Jane Q. Writer

Release date: January 1, 2000

*** START OF THE PROJECT GUTENBERG EBOOK A SAMPLE TALE ***
`;
const GUTENBERG_FOOTER = `
*** END OF THE PROJECT GUTENBERG EBOOK A SAMPLE TALE ***

License boilerplate that must never be read.
`;

function gutenberg(body: string): string {
  return `${GUTENBERG_HEADER}${body}\n${GUTENBERG_FOOTER}`;
}

function words(parsed: ReturnType<typeof parseBook>): string[] {
  return parsed.paragraphs.flatMap((p) => p.text.match(/\S+/g) ?? []);
}

// ── parseBook ─────────────────────────────────────────────────────────────────

describe("parseBook() — header, footer, title, author", () => {
  it("strips the license header and footer and starts on the first real word", () => {
    const parsed = parseBook(gutenberg("Alpha beta gamma.\n\nDelta epsilon."), "x.txt");
    expect(parsed.paragraphs.map((p) => p.text)).toEqual(["Alpha beta gamma.", "Delta epsilon."]);
    const all = parsed.paragraphs.map((p) => p.text).join(" ");
    expect(all).not.toMatch(/Copyright|license|Gutenberg|boilerplate/i);
    expect(parsed.totalWords).toBe(5);
  });

  it("takes title and author from the header lines (and a header with Copyright imports)", () => {
    const parsed = parseBook(gutenberg("Some words here."), "ignored.txt");
    expect(parsed.title).toBe("A Sample Tale");
    expect(parsed.author).toBe("Jane Q. Writer");
  });

  it("joins an indented continuation line onto Title: and Author:", () => {
    const text = `Title: A Very Long\n    Name Indeed\nAuthor: Some\n  Body\n\n*** START OF THIS EBOOK ***\nHello world.`;
    const parsed = parseBook(text, "f.txt");
    expect(parsed.title).toBe("A Very Long Name Indeed");
    expect(parsed.author).toBe("Some Body");
  });

  it("falls back per field: no Author line → Unknown, title kept", () => {
    const text = `Title: Only Title\n\n*** START OF THIS EBOOK ***\nHello world.`;
    const parsed = parseBook(text, "file-name.txt");
    expect(parsed.title).toBe("Only Title");
    expect(parsed.author).toBe("Unknown");
  });

  it("falls back per field: no Title line → file name without extension, author kept", () => {
    const text = `Author: Someone\n\n*** START OF THIS EBOOK ***\nHello world.`;
    const parsed = parseBook(text, "My Book.txt");
    expect(parsed.title).toBe("My Book");
    expect(parsed.author).toBe("Someone");
  });

  it("with no start marker the whole file is the body; title is the file name, author Unknown", () => {
    const parsed = parseBook("Just some text.\n\nMore text.", "my-novel.txt");
    expect(parsed.title).toBe("my-novel");
    expect(parsed.author).toBe("Unknown");
    expect(parsed.totalWords).toBe(5);
  });

  it("only removes the final extension; handles no extension and extension-only names", () => {
    expect(parseBook("Hi there.", "My.Book.v2.txt").title).toBe("My.Book.v2");
    expect(parseBook("Hi there.", "no-extension").title).toBe("no-extension");
    expect(parseBook("Hi there.", ".txt").title).toBe("Untitled");
    expect(parseBook("Hi there.", "   .txt").title).toBe("Untitled");
  });

  it("a footer marker with no start marker is ignored (no header: whole file is the body)", () => {
    const text = "Before the marker.\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\nAfter the marker.";
    const parsed = parseBook(text, "f.txt");
    expect(parsed.title).toBe("f");
    const all = words(parsed).join(" ");
    expect(all).toContain("Before");
    expect(all).toContain("After");
  });

  it("a start marker with no footer runs to the end of the file", () => {
    const parsed = parseBook("Title: T\n*** START OF THIS EBOOK ***\nOne two.\n\nThree four.", "f.txt");
    expect(parsed.totalWords).toBe(4);
  });

  it("keeps front matter after the start marker as part of the body", () => {
    const parsed = parseBook(gutenberg("Produced by Some Volunteers\n\nChapter text."), "f.txt");
    expect(words(parsed)).toContain("Produced");
  });

  it("normalizes whitespace and cuts title and author to 200 characters", () => {
    const longTitle = "x".repeat(250);
    const parsed = parseBook(`Title:   Spaced     Out  \nAuthor: ${longTitle}\n*** START OF X ***\nHi there.`, "f.txt");
    expect(parsed.title).toBe("Spaced Out");
    expect(Array.from(parsed.author)).toHaveLength(200);
  });
});

describe("parseBook() — identity (bookId)", () => {
  it("bookId is the SHA-256 of the cleaned body, independent of header and file name", () => {
    const a = parseBook(gutenberg("Alpha beta.\n\nGamma delta."), "one.txt");
    const b = parseBook("Different header\n*** START OF X ***\nAlpha beta.\n\nGamma delta.\n*** END OF X ***\nnope", "two.txt");
    expect(a.bookId).toBe(b.bookId);
    expect(a.bookId).toBe(crypto.createHash("sha256").update("Alpha beta.\n\nGamma delta.", "utf8").digest("hex"));
    expect(a.bookId).toMatch(/^[0-9a-f]{64}$/);
  });

  it("CR+LF, lone CR and LF line breaks give the same bookId and structure", () => {
    const lf = "Line one of text.\nLine two.\n\nSecond paragraph.";
    const crlf = lf.replace(/\n/g, "\r\n");
    const cr = lf.replace(/\n/g, "\r");
    const ids = [lf, crlf, cr].map((t) => parseBook(t, "f.txt"));
    expect(ids[1]!.bookId).toBe(ids[0]!.bookId);
    expect(ids[2]!.bookId).toBe(ids[0]!.bookId);
    expect(ids[2]!.paragraphs).toEqual(ids[0]!.paragraphs);
  });

  it("ignores trailing whitespace, surrounding blank lines and a leading BOM", () => {
    const a = parseBook("Hello world.  \n\n", "f.txt");
    const b = parseBook("\uFEFF\n\nHello world.", "f.txt");
    expect(a.bookId).toBe(b.bookId);
  });

  it("a body that differs by one word is a different book", () => {
    const a = parseBook("The quick brown fox.", "f.txt");
    const b = parseBook("The quick brown dog.", "f.txt");
    expect(a.bookId).not.toBe(b.bookId);
  });

  it("totalWords equals the sum of paragraph wordCounts and paragraph indexes/firstWords chain", () => {
    const parsed = parseBook("One two three.\n\nFour five.\n\nSix.", "f.txt");
    expect(parsed.totalWords).toBe(parsed.paragraphs.reduce((n, p) => n + p.wordCount, 0));
    parsed.paragraphs.forEach((p, i) => {
      expect(p.index).toBe(i);
      expect(p.firstWord).toBe(i === 0 ? 0 : parsed.paragraphs[i - 1]!.firstWord + parsed.paragraphs[i - 1]!.wordCount);
    });
  });
});

describe("parseBook() — no readable words", () => {
  it.each([
    ["an empty file", ""],
    ["whitespace only", "  \n\n \t\n"],
    ["header and footer with nothing between", "Title: T\n*** START OF X ***\n\n*** END OF X ***\n"],
    ["only punctuation tokens", "--\n\n* * *\n\n---"],
  ])("rejects %s with NO_WORDS", (_label, text) => {
    expect(() => parseBook(text, "f.txt")).toThrowError(
      expect.objectContaining({ code: "NO_WORDS", message: NO_WORDS_MESSAGE })
    );
  });

  it("does not count tokens without a letter or digit, but keeps them in the paragraph text", () => {
    const parsed = parseBook("Wait -- what?", "f.txt");
    expect(parsed.totalWords).toBe(2);
    expect(parsed.paragraphs[0]!.text).toBe("Wait -- what?");
  });
});

describe("parseBook() — chapters", () => {
  it("detects CHAPTER I., CHAPTER II. and CHAPTER 3 as exactly three chapters, titled by their heading", () => {
    const text = "CHAPTER I.\n\nFirst chapter text.\n\nCHAPTER II.\n\nSecond text here.\n\nCHAPTER 3\n\nThird.";
    const parsed = parseBook(text, "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["CHAPTER I.", "CHAPTER II.", "CHAPTER 3"]);
    expect(parsed.chapters.map((c) => c.firstWord)).toEqual([0, 3, 6]);
    expect(parsed.chapters.map((c) => c.firstParagraph)).toEqual([0, 1, 2]);
    expect(parsed.chapters.map((c) => c.index)).toEqual([0, 1, 2]);
    // heading lines are not paragraphs and not words
    expect(words(parsed)).not.toContain("CHAPTER");
  });

  it("titles words before the first chapter heading 'Opening'", () => {
    const parsed = parseBook("A sentence before.\n\nCHAPTER I.\n\nThe story.", "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["Opening", "CHAPTER I."]);
    expect(parsed.chapters[0]).toMatchObject({ firstWord: 0, firstParagraph: 0 });
    expect(parsed.paragraphs[0]!.text).toBe("A sentence before.");
  });

  it("a book with no chapter headings is one chapter titled with the book title", () => {
    const parsed = parseBook(gutenberg("No headings here.\n\nOr here."), "f.txt");
    expect(parsed.chapters).toEqual([{ index: 0, title: "A Sample Tale", firstWord: 0, firstParagraph: 0 }]);
  });

  it("a table-of-contents run of CHAPTER lines creates no chapters", () => {
    const text = [
      "CHAPTER I.",
      "CHAPTER II.",
      "CHAPTER III.",
      "",
      "CHAPTER I.",
      "",
      "Real one.",
      "",
      "CHAPTER II.",
      "",
      "Real two.",
      "",
      "CHAPTER III.",
      "",
      "Real three.",
    ].join("\n");
    const parsed = parseBook(text, "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["CHAPTER I.", "CHAPTER II.", "CHAPTER III."]);
    expect(parsed.chapters.map((c) => c.firstWord)).toEqual([0, 2, 4]);
  });

  it("a table of contents after front matter leaves only Opening plus the real chapters", () => {
    const text = "A Tale\n\nCONTENTS\n\nCHAPTER I.\nCHAPTER II.\n\nCHAPTER I.\n\nOne.\n\nCHAPTER II.\n\nTwo.";
    const parsed = parseBook(text, "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["Opening", "CHAPTER I.", "CHAPTER II."]);
  });

  it("does not treat CHAPTER ONE, BOOK II or PART THREE as chapters; they stay in the text", () => {
    const parsed = parseBook("CHAPTER ONE\n\nBOOK II\n\nPART THREE\n\nSome text.", "f.txt");
    expect(parsed.chapters).toHaveLength(1);
    expect(words(parsed)).toEqual(expect.arrayContaining(["CHAPTER", "ONE", "BOOK", "II", "PART", "THREE"]));
  });

  it("recognizes an indented heading and one directly between text lines (splitting the paragraph)", () => {
    const text = "Text before it.\n   CHAPTER IV.\nText after it.";
    const parsed = parseBook(text, "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["Opening", "CHAPTER IV."]);
    expect(parsed.paragraphs.map((p) => p.text)).toEqual(["Text before it.", "Text after it."]);
    expect(parsed.chapters[1]).toMatchObject({ firstWord: 3, firstParagraph: 1 });
  });

  it("accepts colon and dash separators with a title, and lower-case 'Chapter'", () => {
    const text = "Chapter 1: The Start\n\nOne.\n\nCHAPTER XII - The End\n\nTwo.\n\nCHAPTER 3rd\n\nThree.";
    const parsed = parseBook(text, "f.txt");
    expect(parsed.chapters.map((c) => c.title)).toEqual(["Chapter 1: The Start", "CHAPTER XII - The End"]);
    expect(words(parsed)).toContain("3rd");
  });
});

describe("parseBook() — illustrations, scene breaks, emphasis", () => {
  it("removes single-line and multi-line illustration markers without joining their neighbors", () => {
    const text = [
      "This line is long enough to be joined to its neighbor when wrapped, yes.",
      "[Illustration]",
      "And this one follows the removed marker directly after it all, yes.",
      "",
      "[Illustration: a caption that",
      "wraps over",
      "three lines]",
      "After the block.",
    ].join("\n");
    const parsed = parseBook(text, "f.txt");
    expect(parsed.paragraphs.map((p) => p.text)).toEqual([
      "This line is long enough to be joined to its neighbor when wrapped, yes.",
      "And this one follows the removed marker directly after it all, yes.",
      "After the block.",
    ]);
    expect(words(parsed).join(" ")).not.toMatch(/illustration|caption/i);
  });

  it("treats [Illustration with no closing ] in its block as ordinary text", () => {
    const parsed = parseBook("[Illustration of a house\nwith no end\n\nNext paragraph]", "f.txt");
    expect(parsed.paragraphs[0]!.text).toBe("[Illustration of a house\nwith no end");
    expect(parsed.paragraphs).toHaveLength(2);
    expect(words(parsed)).toContain("[Illustration");
  });

  it("removes scene breaks and marks the next paragraph", () => {
    const parsed = parseBook("First.\n\n*       *       *\n\nSecond.\n\nThird.", "f.txt");
    expect(parsed.paragraphs.map((p) => p.text)).toEqual(["First.", "Second.", "Third."]);
    expect(parsed.paragraphs[1]!.sceneBreakBefore).toBe(true);
    expect(parsed.paragraphs[0]!.sceneBreakBefore).toBeUndefined();
    expect(parsed.paragraphs[2]!.sceneBreakBefore).toBeUndefined();
    expect(words(parsed)).not.toContain("*");
  });

  it("a scene break at the very start or end of the book has no effect", () => {
    const parsed = parseBook("* * *\n\nOnly paragraph.\n\n* * *", "f.txt");
    expect(parsed.paragraphs).toHaveLength(1);
    expect(parsed.paragraphs[0]!.sceneBreakBefore).toBeUndefined();
  });

  it("ends the paragraph at a scene break even with no blank line around it", () => {
    const parsed = parseBook("Before it.\n* * *\nAfter it.", "f.txt");
    expect(parsed.paragraphs.map((p) => p.text)).toEqual(["Before it.", "After it."]);
    expect(parsed.paragraphs[1]!.sceneBreakBefore).toBe(true);
  });

  it("removes emphasis underscores at word edges (including beside punctuation) and keeps inner ones", () => {
    const parsed = parseBook("It was _very_ good, (_very_), _very good_ and snake_case_name.", "f.txt");
    expect(parsed.paragraphs[0]!.text).toBe("It was very good, (very), very good and snake_case_name.");
  });
});

describe("parseBook() — paragraphs and line breaks", () => {
  it("joins prose wrapped at 70 columns into one paragraph", () => {
    const lines = [
      "It was the best of times, it was the worst of times, it was the age of",
      "wisdom, it was the age of foolishness, it was the epoch of belief, it was",
      "the epoch of incredulity.",
    ];
    const parsed = parseBook(lines.join("\n"), "f.txt");
    expect(parsed.paragraphs).toHaveLength(1);
    expect(parsed.paragraphs[0]!.text).toBe(lines.join(" "));
    expect(parsed.paragraphs[0]!.text).not.toContain("\n");
  });

  it("keeps line breaks for short (verse) lines", () => {
    const parsed = parseBook("Twinkle twinkle little star\nHow I wonder what you are\nUp above the world so high", "f.txt");
    expect(parsed.paragraphs).toHaveLength(1);
    expect(parsed.paragraphs[0]!.text).toBe(
      "Twinkle twinkle little star\nHow I wonder what you are\nUp above the world so high"
    );
  });

  it("keeps the line break when either line is indented", () => {
    const long = "This is a long enough line of text that it easily passes fifty chars";
    const parsed = parseBook(`${long}\n    Dear Sir, I write to you\n${long}\nand continue.`, "f.txt");
    // long → indented: kept; indented → long: kept; long → short non-indented: joined.
    expect(parsed.paragraphs[0]!.text).toBe(`${long}\n    Dear Sir, I write to you\n${long} and continue.`);
  });

  it("splits paragraphs at blank lines and numbers them from 0", () => {
    const parsed = parseBook("One.\n\n\n\nTwo.\n\nThree.", "f.txt");
    expect(parsed.paragraphs.map((p) => [p.index, p.text])).toEqual([[0, "One."], [1, "Two."], [2, "Three."]]);
  });

  it("drops a paragraph with no words and keeps indexes contiguous", () => {
    const parsed = parseBook("One.\n\n--\n\nTwo.", "f.txt");
    expect(parsed.paragraphs.map((p) => p.index)).toEqual([0, 1]);
  });
});

// ── decodeBookBytes ───────────────────────────────────────────────────────────

describe("decodeBookBytes()", () => {
  const reject = { code: "NOT_UTF8_TEXT", message: NOT_UTF8_MESSAGE };

  it("decodes UTF-8 including non-Latin text", () => {
    expect(decodeBookBytes(new TextEncoder().encode("héllo wörld — 世界"))).toBe("héllo wörld — 世界");
  });

  it("accepts and ignores a leading UTF-8 BOM", () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("hello")]);
    expect(decodeBookBytes(bytes)).toBe("hello");
  });

  it("rejects invalid UTF-8 byte sequences", () => {
    expect(() => decodeBookBytes(Buffer.from([0x68, 0x69, 0xff, 0xfe, 0x20, 0x68]))).toThrowError(
      expect.objectContaining(reject)
    );
    expect(() => decodeBookBytes(Buffer.from([0x68, 0xc3, 0x28]))).toThrowError(expect.objectContaining(reject));
  });

  it("rejects a NUL byte", () => {
    expect(() => decodeBookBytes(Buffer.from("ab\0cd"))).toThrowError(expect.objectContaining(reject));
  });

  it("rejects UTF-16 (with BOM, either endianness, and without)", () => {
    expect(() => decodeBookBytes(Buffer.from("\ufeffhello", "utf16le"))).toThrowError(expect.objectContaining(reject));
    expect(() => decodeBookBytes(Buffer.from([0xfe, 0xff, 0x00, 0x68]))).toThrowError(expect.objectContaining(reject));
    expect(() => decodeBookBytes(Buffer.from("hello", "utf16le"))).toThrowError(expect.objectContaining(reject));
  });

  it("decodes an empty file to an empty string", () => {
    expect(decodeBookBytes(new Uint8Array())).toBe("");
  });
});

// ── importBook ────────────────────────────────────────────────────────────────

const USER = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";
const TMP_KEY = "tmp/books/550e8400-e29b-41d4-a716-446655440000.txt";
const TMP_KEY_2 = "tmp/books/650e8400-e29b-41d4-a716-446655440000.txt";
const INDEX_KEY = "content/books/index.json";

let s3: InMemoryS3;

function upload(text: string | Uint8Array, key = TMP_KEY): void {
  if (typeof text === "string") s3.putText(key, text);
  else s3.putBytes(key, text);
}

function importIt(userId = USER, key = TMP_KEY, fileName = "book.txt") {
  return importBook(userId, { key, fileName });
}

function readIndex(): BookIndex | null {
  return s3.getJson<BookIndex>(INDEX_KEY);
}

describe("importBook()", () => {
  beforeEach(() => {
    s3 = new InMemoryS3();
  });

  it("stores a new book, adds an index entry (newest first), and deletes the temp object", async () => {
    upload(gutenberg("Alpha beta.\n\nGamma delta."));
    const result = await importIt();

    expect(result).toMatchObject({
      status: "IMPORTED",
      title: "A Sample Tale",
      author: "Jane Q. Writer",
      totalWords: 4,
      chapterCount: 1,
    });
    const { bookId } = result;
    const book = s3.getJson<Book>(`content/books/${bookId}.json`)!;
    expect(book.scope).toBe("shared");
    expect(book.totalWords).toBe(book.paragraphs.reduce((n, p) => n + p.wordCount, 0));
    expect(book.bookId).toBe(crypto.createHash("sha256").update("Alpha beta.\n\nGamma delta.").digest("hex"));
    expect(readIndex()!.books).toEqual([
      { bookId, title: "A Sample Tale", author: "Jane Q. Writer", importedAt: book.importedAt, totalWords: 4, hidden: false },
    ]);
    expect(s3.has(TMP_KEY)).toBe(false);
    expect(s3.deletes).toContain(TMP_KEY);
  });

  it("writes the index with no-store caching and never overwrites a book file", async () => {
    upload("One two three.");
    const { bookId } = await importIt();
    expect(s3.puts.find((p) => p.key === INDEX_KEY)!.cacheControl).toBe("no-store");
    upload("One two three.", TMP_KEY_2);
    await importIt(USER, TMP_KEY_2);
    expect(s3.putsTo(`content/books/${bookId}.json`)).toBe(1);
  });

  it("puts a second, different book first on the shelf; same title is still a second row", async () => {
    upload("Same title text one.");
    const a = await importIt(USER, TMP_KEY, "same.txt");
    upload("Same title text two.", TMP_KEY_2);
    const b = await importIt(USER, TMP_KEY_2, "same.txt");
    expect(a.bookId).not.toBe(b.bookId);
    expect(readIndex()!.books.map((x) => x.bookId)).toEqual([b.bookId, a.bookId]);
  });

  it("returns DUPLICATE for identical cleaned text: no new file, one shelf row, first title kept", async () => {
    upload(gutenberg("Alpha beta.\n\nGamma delta."));
    const first = await importIt();
    upload("Totally different header\n*** START OF X ***\nAlpha beta.\n\nGamma delta.", TMP_KEY_2);
    const second = await importBook(USER_2, { key: TMP_KEY_2, fileName: "other-name.txt" });

    expect(second).toEqual({
      status: "DUPLICATE",
      bookId: first.bookId,
      title: "A Sample Tale",
      author: "Jane Q. Writer",
      restored: false,
      hasSavedPosition: false,
    });
    expect(s3.putsTo(`content/books/${first.bookId}.json`)).toBe(1);
    expect(readIndex()!.books).toHaveLength(1);
    expect(s3.has(TMP_KEY_2)).toBe(false);
  });

  it("reports hasSavedPosition for the importing user and leaves the position untouched", async () => {
    upload("Alpha beta gamma.");
    const first = await importIt();
    const posKey = `users/${USER}/reading/${first.bookId}.json`;
    s3.putJson(posKey, { bookId: first.bookId, wordIndex: 1, chapter: 0, wpm: 300, finished: false, updatedAt: "2026-12-18T00:00:00.000Z" });
    const before = s3.putsTo(posKey);

    upload("Alpha beta gamma.", TMP_KEY_2);
    const mine = await importIt(USER, TMP_KEY_2);
    upload("Alpha beta gamma.");
    const theirs = await importIt(USER_2);

    expect(mine).toMatchObject({ status: "DUPLICATE", hasSavedPosition: true });
    expect(theirs).toMatchObject({ status: "DUPLICATE", hasSavedPosition: false });
    expect(s3.putsTo(posKey)).toBe(before);
  });

  it("re-importing a hidden book restores it", async () => {
    upload("Alpha beta gamma.");
    const first = await importIt();
    const index = readIndex()!;
    s3.putJson(INDEX_KEY, { books: index.books.map((b) => ({ ...b, hidden: true })) });

    upload("Alpha beta gamma.", TMP_KEY_2);
    const again = await importIt(USER, TMP_KEY_2);

    expect(again).toMatchObject({ status: "DUPLICATE", restored: true });
    expect(readIndex()!.books.find((b) => b.bookId === first.bookId)!.hidden).toBe(false);
    expect(s3.putsTo(`content/books/${first.bookId}.json`)).toBe(1);
  });

  it("adds the missing index entry when the book file exists without one (repair)", async () => {
    upload("Alpha beta gamma.");
    const first = await importIt();
    s3.objects.delete(INDEX_KEY);

    upload("Alpha beta gamma.", TMP_KEY_2);
    const again = await importIt(USER, TMP_KEY_2);

    expect(again).toMatchObject({ status: "DUPLICATE", restored: false });
    expect(readIndex()!.books.map((b) => b.bookId)).toEqual([first.bookId]);
  });

  it("two simultaneous imports of the same file return the same bookId and leave one row", async () => {
    upload("Alpha beta gamma.");
    upload("Alpha beta gamma.", TMP_KEY_2);
    const [a, b] = await Promise.all([importIt(USER, TMP_KEY), importIt(USER_2, TMP_KEY_2)]);
    expect(a.bookId).toBe(b.bookId);
    expect([a.status, b.status].sort()).toEqual(["DUPLICATE", "IMPORTED"]);
    expect(readIndex()!.books).toHaveLength(1);
  });

  describe("rejections write nothing and delete the temp object", () => {
    const expectNothingWritten = (): void => {
      expect(s3.keysWithPrefix("content/books/")).toEqual([]);
      expect(s3.keysWithPrefix("users/")).toEqual([]);
      expect(s3.has(TMP_KEY)).toBe(false);
      expect(s3.deletes).toContain(TMP_KEY);
    };

    it("FILE_TOO_LARGE at 5,242,881 bytes (without reading it)", async () => {
      upload(new Uint8Array(5_242_881).fill(0x61));
      await expect(importIt()).rejects.toMatchObject({ code: "FILE_TOO_LARGE", message: FILE_TOO_LARGE_MESSAGE });
      expectNothingWritten();
    });

    it("accepts exactly 5,242,880 bytes of valid text", async () => {
      const text = "a ".repeat(2_621_440);
      expect(Buffer.byteLength(text)).toBe(5_242_880);
      upload(text);
      const result = await importIt();
      expect(result).toMatchObject({ status: "IMPORTED", totalWords: 2_621_440 });
      expect(s3.has(TMP_KEY)).toBe(false);
    });

    it("NOT_UTF8_TEXT for invalid bytes, NUL bytes and UTF-16", async () => {
      for (const bytes of [
        Buffer.from([0x68, 0x69, 0xff, 0x20, 0x68]),
        Buffer.from("ab\0cd"),
        Buffer.from("\ufeffhello world", "utf16le"),
      ]) {
        upload(bytes);
        await expect(importIt()).rejects.toMatchObject({ code: "NOT_UTF8_TEXT", message: NOT_UTF8_MESSAGE });
        expectNothingWritten();
      }
    });

    it("NO_WORDS for an empty file and for a header + footer with nothing between", async () => {
      upload("");
      await expect(importIt()).rejects.toMatchObject({ code: "NO_WORDS", message: NO_WORDS_MESSAGE });
      expectNothingWritten();
      upload("Title: T\n*** START OF X ***\n\n*** END OF X ***\nlicense text");
      await expect(importIt()).rejects.toMatchObject({ code: "NO_WORDS" });
      expectNothingWritten();
    });

    it("checks size before UTF-8 and UTF-8 before the no-words check", async () => {
      upload(Buffer.concat([Buffer.from("\0"), Buffer.alloc(5_242_881, 0x61)]));
      await expect(importIt()).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
      upload(Buffer.from([0xff, 0xfe, 0xfd]));
      await expect(importIt()).rejects.toMatchObject({ code: "NOT_UTF8_TEXT" });
    });

    it("a missing temp object is a ValidationError naming the key", async () => {
      await expect(importIt()).rejects.toSatisfy(
        (e: unknown) => e instanceof ValidationError && e.fields.key === UPLOAD_NOT_FOUND_MESSAGE
      );
      expect(s3.keysWithPrefix("content/books/")).toEqual([]);
    });
  });

  it("IMPORT_FAILED when the book was written but the index update failed; re-import repairs", async () => {
    upload("Alpha beta gamma.");
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("InternalError", 500) : undefined);
    await expect(importIt()).rejects.toMatchObject({ code: "IMPORT_FAILED" });
    expect(s3.keysWithPrefix("content/books/").length).toBe(1);
    expect(s3.has(TMP_KEY)).toBe(false);

    s3.putFailure = undefined;
    upload("Alpha beta gamma.");
    const again = await importIt();
    expect(again).toMatchObject({ status: "DUPLICATE" });
    expect(readIndex()!.books).toHaveLength(1);
  });

  it("WriteConflictError when the index write conflicts on every retry", async () => {
    upload("Alpha beta gamma.");
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("PreconditionFailed", 412) : undefined);
    await expect(importIt()).rejects.toBeInstanceOf(WriteConflictError);
    expect(s3.has(TMP_KEY)).toBe(false);
  }, 10_000);

  it("never logs file contents or titles", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    upload("SECRET-PASSAGE-TEXT here.");
    await importIt(USER, TMP_KEY, "SECRET-FILE-NAME.txt");
    const logged = [...spy.mock.calls, ...err.mock.calls].flat().join("\n");
    expect(logged).not.toContain("SECRET");
    spy.mockRestore();
    err.mockRestore();
  });
});

describe("BookImportError", () => {
  it("carries a code", () => {
    const err = new BookImportError("NO_WORDS", "m");
    expect(err.code).toBe("NO_WORDS");
    expect(err.name).toBe("BookImportError");
  });
});
