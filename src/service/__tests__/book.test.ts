import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryS3, s3Error } from "../../__tests__/in-memory-s3";
import { getPosition, listPositions, savePosition, setHidden, chapterForWord } from "../book";
import { ValidationError } from "../errors";
import { WriteConflictError } from "../../repository/errors";
import type { BookIndex } from "../../types/book";

const USER = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";
const BOOK_ID = "a".repeat(64);
const OTHER_BOOK_ID = "b".repeat(64);
const INDEX_KEY = "content/books/index.json";

// 10 words: chapter 0 = words 0–3, chapter 1 = 4–6, chapter 2 = 7–9.
const BOOK = {
  bookId: BOOK_ID,
  title: "T",
  author: "A",
  importedAt: "2026-12-18T00:00:00.000Z",
  scope: "shared",
  totalWords: 10,
  chapters: [
    { index: 0, title: "Opening", firstWord: 0, firstParagraph: 0 },
    { index: 1, title: "CHAPTER I.", firstWord: 4, firstParagraph: 1 },
    { index: 2, title: "CHAPTER II.", firstWord: 7, firstParagraph: 2 },
  ],
  paragraphs: [
    { index: 0, text: "a b c d", firstWord: 0, wordCount: 4 },
    { index: 1, text: "e f g", firstWord: 4, wordCount: 3 },
    { index: 2, text: "h i j", firstWord: 7, wordCount: 3 },
  ],
};

const ENTRY = {
  bookId: BOOK_ID,
  title: "T",
  author: "A",
  importedAt: "2026-12-18T00:00:00.000Z",
  totalWords: 10,
  hidden: false,
};

let s3: InMemoryS3;

beforeEach(() => {
  s3 = new InMemoryS3();
  s3.putJson(`content/books/${BOOK_ID}.json`, BOOK);
  s3.putJson(INDEX_KEY, { books: [ENTRY] });
});

describe("chapterForWord()", () => {
  it("returns the chapter containing the word, switching exactly at firstWord", () => {
    expect(chapterForWord(BOOK, 0)).toBe(0);
    expect(chapterForWord(BOOK, 3)).toBe(0);
    expect(chapterForWord(BOOK, 4)).toBe(1);
    expect(chapterForWord(BOOK, 6)).toBe(1);
    expect(chapterForWord(BOOK, 7)).toBe(2);
    expect(chapterForWord(BOOK, 9)).toBe(2);
  });
});

describe("savePosition()", () => {
  it("derives chapter from wordIndex (first word of chapter 2 → 2; the word before → 1)", async () => {
    expect((await savePosition(USER, BOOK_ID, { wordIndex: 7, wpm: 300, wordsInFlash: 1 }))!.chapter).toBe(2);
    expect((await savePosition(USER, BOOK_ID, { wordIndex: 6, wpm: 300, wordsInFlash: 1 }))!.chapter).toBe(1);
  });

  it("derives finished: true when the flash reaches the last word, otherwise false", async () => {
    const save = (wordIndex: number, wordsInFlash: number) =>
      savePosition(USER, BOOK_ID, { wordIndex, wpm: 300, wordsInFlash });
    expect((await save(9, 1))!.finished).toBe(true); // wordIndex + 1 = totalWords
    expect((await save(8, 2))!.finished).toBe(true); // = totalWords
    expect((await save(8, 4))!.finished).toBe(true); // > totalWords
    expect((await save(8, 1))!.finished).toBe(false);
    expect((await save(5, 4))!.finished).toBe(false); // 9 < 10
    expect((await save(6, 4))!.finished).toBe(true); // 10 ≥ 10
  });

  it("persists the position under the user's reading prefix with a server timestamp", async () => {
    const saved = await savePosition(USER, BOOK_ID, { wordIndex: 5, wpm: 450, wordsInFlash: 2 });
    expect(saved).toMatchObject({ bookId: BOOK_ID, wordIndex: 5, chapter: 1, wpm: 450, finished: false });
    expect(new Date(saved!.updatedAt).toISOString()).toBe(saved!.updatedAt);
    expect(s3.getJson(`users/${USER}/reading/${BOOK_ID}.json`)).toEqual(saved);
    expect(s3.puts.find((p) => p.key.startsWith("users/"))!.cacheControl).toBe("no-store");
  });

  it("replaces an earlier position (last write wins)", async () => {
    await savePosition(USER, BOOK_ID, { wordIndex: 2, wpm: 300, wordsInFlash: 1 });
    await savePosition(USER, BOOK_ID, { wordIndex: 8, wpm: 500, wordsInFlash: 1 });
    expect(await getPosition(USER, BOOK_ID)).toMatchObject({ wordIndex: 8, wpm: 500 });
  });

  it("rejects wordIndex at or past totalWords with a ValidationError naming wordIndex, writing nothing", async () => {
    for (const wordIndex of [10, 11, 5000]) {
      await expect(savePosition(USER, BOOK_ID, { wordIndex, wpm: 300, wordsInFlash: 1 })).rejects.toSatisfy(
        (e: unknown) => e instanceof ValidationError && "wordIndex" in e.fields
      );
    }
    expect(s3.keysWithPrefix("users/")).toEqual([]);
  });

  it("returns null when there is no book file", async () => {
    expect(await savePosition(USER, OTHER_BOOK_ID, { wordIndex: 0, wpm: 300, wordsInFlash: 1 })).toBeNull();
    expect(s3.keysWithPrefix("users/")).toEqual([]);
  });

  it("allows a one-word book to be Finished after its first save", async () => {
    const one = "c".repeat(64);
    s3.putJson(`content/books/${one}.json`, { ...BOOK, bookId: one, totalWords: 1, chapters: [BOOK.chapters[0]] });
    expect(await getPosition(USER, one)).toBeNull();
    expect((await savePosition(USER, one, { wordIndex: 0, wpm: 300, wordsInFlash: 1 }))!.finished).toBe(true);
  });
});

describe("getPosition() / listPositions()", () => {
  it("returns null for a confirmed absence", async () => {
    expect(await getPosition(USER, BOOK_ID)).toBeNull();
    expect(await listPositions(USER)).toEqual([]);
  });

  it("never returns one user's position to another user", async () => {
    await savePosition(USER, BOOK_ID, { wordIndex: 3, wpm: 300, wordsInFlash: 1 });
    expect(await getPosition(USER_2, BOOK_ID)).toBeNull();
    expect(await listPositions(USER_2)).toEqual([]);
    expect(await listPositions(USER)).toHaveLength(1);
  });

  it("lists all of a user's positions and skips invalid objects", async () => {
    s3.putJson(`content/books/${OTHER_BOOK_ID}.json`, { ...BOOK, bookId: OTHER_BOOK_ID });
    await savePosition(USER, BOOK_ID, { wordIndex: 3, wpm: 300, wordsInFlash: 1 });
    await savePosition(USER, OTHER_BOOK_ID, { wordIndex: 9, wpm: 200, wordsInFlash: 1 });
    s3.putJson(`users/${USER}/reading/${"d".repeat(64)}.json`, { nonsense: true });
    const list = await listPositions(USER);
    expect(list.map((p) => p.bookId).sort()).toEqual([BOOK_ID, OTHER_BOOK_ID]);
  });
});

describe("setHidden()", () => {
  const index = (): BookIndex => s3.getJson<BookIndex>(INDEX_KEY)!;

  it("hides and restores the index entry without rewriting the book file", async () => {
    expect(await setHidden(BOOK_ID, true)).toEqual({ bookId: BOOK_ID, hidden: true });
    expect(index().books[0]!.hidden).toBe(true);
    expect(await setHidden(BOOK_ID, false)).toEqual({ bookId: BOOK_ID, hidden: false });
    expect(index().books[0]!.hidden).toBe(false);
    expect(s3.putsTo(`content/books/${BOOK_ID}.json`)).toBe(0);
    expect(s3.deletes).toEqual([]);
    expect(s3.getJson(`content/books/${BOOK_ID}.json`)).toEqual(BOOK);
  });

  it("does not touch positions or other books", async () => {
    s3.putJson(INDEX_KEY, { books: [{ ...ENTRY, bookId: OTHER_BOOK_ID }, ENTRY] });
    await savePosition(USER, BOOK_ID, { wordIndex: 3, wpm: 300, wordsInFlash: 1 });
    const before = s3.getJson(`users/${USER}/reading/${BOOK_ID}.json`);
    await setHidden(BOOK_ID, true);
    expect(s3.getJson(`users/${USER}/reading/${BOOK_ID}.json`)).toEqual(before);
    expect(index().books.find((b) => b.bookId === OTHER_BOOK_ID)!.hidden).toBe(false);
  });

  it("is idempotent: hiding a hidden book or restoring a visible one writes nothing", async () => {
    const before = s3.puts.length;
    expect(await setHidden(BOOK_ID, false)).toEqual({ bookId: BOOK_ID, hidden: false });
    expect(s3.puts.length).toBe(before);
    await setHidden(BOOK_ID, true);
    const afterFirst = s3.puts.length;
    expect(await setHidden(BOOK_ID, true)).toEqual({ bookId: BOOK_ID, hidden: true });
    expect(s3.puts.length).toBe(afterFirst);
  });

  it("returns null for an id not in the index (and for a missing index)", async () => {
    expect(await setHidden(OTHER_BOOK_ID, true)).toBeNull();
    s3.objects.delete(INDEX_KEY);
    expect(await setHidden(BOOK_ID, true)).toBeNull();
    expect(s3.has(INDEX_KEY)).toBe(false);
  });

  it("reads an index entry with a missing hidden flag as visible", async () => {
    const { hidden: _hidden, ...noFlag } = ENTRY;
    s3.putJson(INDEX_KEY, { books: [noFlag] });
    expect(await setHidden(BOOK_ID, false)).toEqual({ bookId: BOOK_ID, hidden: false });
    expect(s3.puts.filter((p) => p.key === INDEX_KEY)).toHaveLength(0);
    await setHidden(BOOK_ID, true);
    expect(index().books[0]!.hidden).toBe(true);
  });

  it("throws WriteConflictError after 3 retries of a conflicting index write", async () => {
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("PreconditionFailed", 412) : undefined);
    await expect(setHidden(BOOK_ID, true)).rejects.toBeInstanceOf(WriteConflictError);
    expect(index().books[0]!.hidden).toBe(false);
  }, 10_000);
});
