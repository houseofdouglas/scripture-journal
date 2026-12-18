import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../service/auth", () => ({
  verifyToken: vi.fn(),
  isAdmin: vi.fn(),
}));

// getSignedUrl signs locally and would need real credentials — mock the presigner.
const mockGetSignedUrl = vi.fn();
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

import * as authService from "../../service/auth";
import { InMemoryS3, s3Error } from "../../__tests__/in-memory-s3";
import { createApp } from "../app";
import { registerBookRoutes } from "../book";
import type { BookIndex } from "../../types/book";

const mockVerifyToken = vi.mocked(authService.verifyToken);

const USER = "11111111-1111-4111-8111-111111111111";
const USER_2 = "22222222-2222-4222-8222-222222222222";
const payloadFor = (sub: string) => ({ sub, username: "peter", iat: 1000000, exp: 9999999 });
const TMP_KEY = "tmp/books/550e8400-e29b-41d4-a716-446655440000.txt";
const INDEX_KEY = "content/books/index.json";

let s3: InMemoryS3;
let app: ReturnType<typeof buildApp>;

function buildApp() {
  const a = createApp();
  registerBookRoutes(a);
  return a;
}

async function call(method: string, path: string, opts: { body?: unknown; raw?: string; auth?: boolean } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.auth !== false) headers["Authorization"] = "Bearer t";
  const body = method === "GET" ? null : (opts.raw ?? (opts.body === undefined ? null : JSON.stringify(opts.body)));
  return app.request(`/api${path}`, { method, headers, body });
}

async function importText(text: string | Uint8Array, fileName = "book.txt", key = TMP_KEY) {
  if (typeof text === "string") s3.putText(key, text);
  else s3.putBytes(key, text);
  return call("POST", "/books/import", { body: { key, fileName } });
}

beforeEach(() => {
  vi.clearAllMocks();
  s3 = new InMemoryS3();
  app = buildApp();
  mockVerifyToken.mockResolvedValue(payloadFor(USER));
});

describe("authentication", () => {
  const routes: Array<[string, string]> = [
    ["POST", "/books/import/upload-url"],
    ["POST", "/books/import"],
    ["GET", "/books/reading"],
    ["GET", `/books/${"a".repeat(64)}/position`],
    ["PUT", `/books/${"a".repeat(64)}/position`],
    ["POST", `/books/${"a".repeat(64)}/hide`],
    ["POST", `/books/${"a".repeat(64)}/restore`],
  ];
  it.each(routes)("%s %s returns 401 without a token", async (method, path) => {
    const res = await call(method, path, { auth: false, body: {} });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("UNAUTHORIZED");
  });

  it("allows PUT through CORS preflight", async () => {
    const res = await app.request("/api/books/x/position", {
      method: "OPTIONS",
      headers: { Origin: "https://test.cloudfront.net", "Access-Control-Request-Method": "PUT" },
    });
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("PUT");
  });
});

describe("POST /books/import/upload-url", () => {
  it("returns { data: { uploadUrl, key } } with a tmp/books/<uuid>.txt key and a text/plain, 5-minute presign", async () => {
    mockGetSignedUrl.mockResolvedValue("https://bucket.s3.amazonaws.com/tmp/books/x?sig=abc");
    const res = await call("POST", "/books/import/upload-url");
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.uploadUrl).toBe("https://bucket.s3.amazonaws.com/tmp/books/x?sig=abc");
    expect(data.key).toMatch(/^tmp\/books\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.txt$/);
    const [, command, options] = mockGetSignedUrl.mock.calls[0]!;
    expect((command as { input: { Key: string; ContentType: string } }).input).toMatchObject({
      Key: data.key,
      ContentType: "text/plain",
    });
    expect((options as { expiresIn: number }).expiresIn).toBe(300);
  });
});

describe("POST /books/import", () => {
  it("returns 200 IMPORTED with the spec shape, stores the book, and deletes the temp object", async () => {
    const res = await importText("Title: Sample\nAuthor: Me\n*** START OF X ***\nCHAPTER I.\n\nOne two.\n\nCHAPTER II.\n\nThree.\n*** END OF X ***\nlicense");
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toEqual({
      status: "IMPORTED",
      bookId: expect.stringMatching(/^[0-9a-f]{64}$/),
      title: "Sample",
      author: "Me",
      totalWords: 3,
      chapterCount: 2,
    });
    expect(s3.has(`content/books/${data.bookId}.json`)).toBe(true);
    expect(s3.has(TMP_KEY)).toBe(false);
  });

  it("returns 200 DUPLICATE with restored and hasSavedPosition", async () => {
    const first = (await (await importText("One two three.")).json()).data;
    const index = s3.getJson<BookIndex>(INDEX_KEY)!;
    s3.putJson(INDEX_KEY, { books: index.books.map((b) => ({ ...b, hidden: true })) });
    await call("PUT", `/books/${first.bookId}/position`, { body: { wordIndex: 1, wpm: 300, wordsInFlash: 1 } });

    const res = await importText("One two three.", "again.txt");
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      status: "DUPLICATE",
      bookId: first.bookId,
      title: "book",
      author: "Unknown",
      restored: true,
      hasSavedPosition: true,
    });
  });

  it("returns 422 FILE_TOO_LARGE for a 5,242,881-byte object and deletes it", async () => {
    const res = await importText(new Uint8Array(5_242_881).fill(0x61));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "FILE_TOO_LARGE",
      message: "That file is larger than 5 MiB. Choose a smaller plain-text book.",
    });
    expect(s3.has(TMP_KEY)).toBe(false);
    expect(s3.keysWithPrefix("content/books/")).toEqual([]);
  });

  it("returns 422 NOT_UTF8_TEXT", async () => {
    const res = await importText(Buffer.from([0x68, 0xff, 0xfe, 0x20]));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "NOT_UTF8_TEXT",
      message: "That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.",
    });
    expect(s3.has(TMP_KEY)).toBe(false);
  });

  it("returns 422 NO_WORDS", async () => {
    const res = await importText("*** START OF X ***\n*** END OF X ***");
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: "NO_WORDS",
      message: "That file has no readable words after the license text was removed.",
    });
    expect(s3.keysWithPrefix("content/books/")).toEqual([]);
  });

  it("returns 422 VALIDATION_ERROR for keys outside tmp/books/<uuid>.txt, naming key", async () => {
    for (const key of [
      "tmp/extract/550e8400-e29b-41d4-a716-446655440000.pdf",
      "content/books/index.json",
      "tmp/books/../../users/x.txt",
      "tmp/books/not-a-uuid.txt",
      "tmp/books/550e8400-e29b-41d4-a716-446655440000.txt/extra",
    ]) {
      s3.putText(key, "secret words here");
      const res = await call("POST", "/books/import", { body: { key, fileName: "a.txt" } });
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.error).toBe("VALIDATION_ERROR");
      expect(body.fields).toHaveProperty("key");
      expect(s3.has(key)).toBe(true); // a non-conforming key is never touched
    }
  });

  it("returns 422 VALIDATION_ERROR for a bad fileName and for non-JSON bodies", async () => {
    for (const fileName of ["", "x".repeat(256), 5]) {
      const res = await call("POST", "/books/import", { body: { key: TMP_KEY, fileName } });
      expect(res.status).toBe(422);
      expect((await res.json()).fields).toHaveProperty("fileName");
    }
    const res = await call("POST", "/books/import", { raw: "not json" });
    expect(res.status).toBe(422);
  });

  it("accepts a 255-character fileName", async () => {
    s3.putText(TMP_KEY, "Some words.");
    const res = await call("POST", "/books/import", { body: { key: TMP_KEY, fileName: "x".repeat(255) } });
    expect(res.status).toBe(200);
  });

  it("returns 422 VALIDATION_ERROR with the not-found message when the temp object does not exist", async () => {
    const res = await call("POST", "/books/import", { body: { key: TMP_KEY, fileName: "a.txt" } });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: "VALIDATION_ERROR",
      message: "The uploaded file was not found. Choose the file again.",
    });
  });

  it("returns 500 IMPORT_FAILED when the book was written but the index update failed", async () => {
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("InternalError", 500) : undefined);
    const res = await importText("Alpha beta.");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "IMPORT_FAILED",
      message: "Couldn't add the book. Try importing the same file again.",
    });
    expect(s3.has(TMP_KEY)).toBe(false);
  });

  it("returns 500 IMPORT_FAILED for an unexpected failure, without echoing its message", async () => {
    s3.putFailure = (key) => (key.startsWith("content/books/") ? new Error("boom: SECRET-TEXT") : undefined);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await importText("Alpha beta.");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("IMPORT_FAILED");
    expect(errSpy.mock.calls.flat().join("")).not.toContain("SECRET");
    errSpy.mockRestore();
  });

  it("returns 409 WRITE_CONFLICT when the index write conflicts on every retry", async () => {
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("PreconditionFailed", 412) : undefined);
    const res = await importText("Alpha beta.");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "WRITE_CONFLICT",
      message: "Could not update the book shelf. Please try again.",
    });
    expect(s3.has(TMP_KEY)).toBe(false);
  }, 10_000);
});

describe("position routes", () => {
  let bookId: string;

  beforeEach(async () => {
    // chapters: CHAPTER I. firstWord 0, CHAPTER II. firstWord 4, CHAPTER III. firstWord 7 → 10 words
    const text = "CHAPTER I.\n\na b c d\n\nCHAPTER II.\n\ne f g\n\nCHAPTER III.\n\nh i j";
    bookId = (await (await importText(text)).json()).data.bookId;
  });

  const put = (body: unknown, id = bookId) => call("PUT", `/books/${id}/position`, { body });
  const OK = { wordIndex: 2, wpm: 300, wordsInFlash: 1 };

  it("PUT returns the saved position with server-derived chapter and finished", async () => {
    const res = await put({ wordIndex: 7, wpm: 600, wordsInFlash: 2 });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()).data).toEqual({
      bookId,
      wordIndex: 7,
      chapter: 2,
      wpm: 600,
      finished: false,
      updatedAt: expect.any(String),
    });
    expect((await (await put({ wordIndex: 6, wpm: 300, wordsInFlash: 1 })).json()).data.chapter).toBe(1);
    expect((await (await put({ wordIndex: 7, wpm: 300, wordsInFlash: 4 })).json()).data.finished).toBe(true);
    expect((await (await put({ wordIndex: 9, wpm: 300, wordsInFlash: 1 })).json()).data.finished).toBe(true);
  });

  it("ignores client-supplied userId, chapter and finished; writes only under the session user's prefix", async () => {
    const res = await put({ ...OK, userId: USER_2, chapter: 2, finished: true });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ chapter: 0, finished: false });
    expect(s3.keysWithPrefix("users/")).toEqual([`users/${USER}/reading/${bookId}.json`]);
  });

  it.each([
    ["wordIndex equal to totalWords", { ...OK, wordIndex: 10 }, "wordIndex"],
    ["wordIndex of -1", { ...OK, wordIndex: -1 }, "wordIndex"],
    ["a non-integer wordIndex", { ...OK, wordIndex: 1.5 }, "wordIndex"],
    ["wpm of 99", { ...OK, wpm: 99 }, "wpm"],
    ["wpm of 1001", { ...OK, wpm: 1001 }, "wpm"],
    ["wordsInFlash of 0", { ...OK, wordsInFlash: 0 }, "wordsInFlash"],
    ["wordsInFlash of 5", { ...OK, wordsInFlash: 5 }, "wordsInFlash"],
    ["a missing wpm", { wordIndex: 1, wordsInFlash: 1 }, "wpm"],
    ["a string wordIndex", { ...OK, wordIndex: "3" }, "wordIndex"],
  ])("PUT with %s returns 422 naming the field", async (_label, body, field) => {
    const res = await put(body);
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toBe("VALIDATION_ERROR");
    expect(json.fields).toHaveProperty(field);
    expect(s3.keysWithPrefix("users/")).toEqual([]);
  });

  it("PUT accepts the range boundaries", async () => {
    for (const body of [
      { wordIndex: 0, wpm: 100, wordsInFlash: 1 },
      { wordIndex: 9, wpm: 1000, wordsInFlash: 4 },
    ]) {
      expect((await put(body)).status).toBe(200);
    }
  });

  it("PUT returns 422 for malformed JSON and for a bad bookId", async () => {
    expect((await call("PUT", `/books/${bookId}/position`, { raw: "{" })).status).toBe(422);
    const res = await put(OK, "NOT-HEX");
    expect(res.status).toBe(422);
    expect((await res.json()).fields).toHaveProperty("bookId");
  });

  it("PUT returns 404 NOT_FOUND when no book file exists", async () => {
    const res = await put(OK, "e".repeat(64));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "NOT_FOUND", message: "Book not found" });
  });

  it("GET position returns data: null for a confirmed absence, then the saved position; no-store", async () => {
    const none = await call("GET", `/books/${bookId}/position`);
    expect(none.status).toBe(200);
    expect(none.headers.get("Cache-Control")).toBe("no-store");
    expect(await none.json()).toEqual({ data: null });

    await put({ wordIndex: 5, wpm: 450, wordsInFlash: 1 });
    const saved = await call("GET", `/books/${bookId}/position`);
    expect((await saved.json()).data).toMatchObject({ bookId, wordIndex: 5, wpm: 450, chapter: 1 });
  });

  it("GET position returns 422 for a bookId that is not 64 lowercase hex", async () => {
    for (const id of ["abc", "A".repeat(64), "g".repeat(64), "a".repeat(65)]) {
      const res = await call("GET", `/books/${id}/position`);
      expect(res.status).toBe(422);
    }
  });

  it("another user never sees this user's position, and an immediate re-read sees the latest write", async () => {
    await put({ wordIndex: 3, wpm: 300, wordsInFlash: 1 });
    await put({ wordIndex: 8, wpm: 300, wordsInFlash: 1 });
    expect((await (await call("GET", `/books/${bookId}/position`)).json()).data.wordIndex).toBe(8);

    mockVerifyToken.mockResolvedValue(payloadFor(USER_2));
    expect(await (await call("GET", `/books/${bookId}/position`)).json()).toEqual({ data: null });
    expect(await (await call("GET", "/books/reading")).json()).toEqual({ data: { positions: [] } });
  });

  it("GET /books/reading lists the user's positions (empty array when none)", async () => {
    expect(await (await call("GET", "/books/reading")).json()).toEqual({ data: { positions: [] } });
    await put({ wordIndex: 3, wpm: 300, wordsInFlash: 1 });
    const res = await call("GET", "/books/reading");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()).data.positions).toEqual([
      { bookId, wordIndex: 3, chapter: 0, wpm: 300, finished: false, updatedAt: expect.any(String) },
    ]);
  });
});

describe("hide / restore", () => {
  let bookId: string;
  const bookFile = (): string => `content/books/${bookId}.json`;

  beforeEach(async () => {
    bookId = (await (await importText("Alpha beta gamma.")).json()).data.bookId;
  });

  it("hide returns { data: { bookId, hidden: true } } and restore { hidden: false }, never rewriting the book file", async () => {
    const hide = await call("POST", `/books/${bookId}/hide`);
    expect(hide.status).toBe(200);
    expect(await hide.json()).toEqual({ data: { bookId, hidden: true } });
    expect(s3.getJson<BookIndex>(INDEX_KEY)!.books[0]!.hidden).toBe(true);

    const restore = await call("POST", `/books/${bookId}/restore`);
    expect(restore.status).toBe(200);
    expect(await restore.json()).toEqual({ data: { bookId, hidden: false } });
    expect(s3.getJson<BookIndex>(INDEX_KEY)!.books[0]!.hidden).toBe(false);

    expect(s3.putsTo(bookFile())).toBe(1); // only the original import write
    expect(s3.deletes.filter((k) => k === bookFile())).toEqual([]);
  });

  it("is idempotent", async () => {
    const restore = await call("POST", `/books/${bookId}/restore`);
    expect(restore.status).toBe(200);
    await call("POST", `/books/${bookId}/hide`);
    const again = await call("POST", `/books/${bookId}/hide`);
    expect(again.status).toBe(200);
    expect((await again.json()).data.hidden).toBe(true);
  });

  it("returns 404 NOT_FOUND for an id not in the index", async () => {
    for (const action of ["hide", "restore"]) {
      const res = await call("POST", `/books/${"f".repeat(64)}/${action}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "NOT_FOUND", message: "Book not found in index" });
    }
  });

  it("returns 422 for a malformed bookId", async () => {
    expect((await call("POST", "/books/nope/hide")).status).toBe(422);
    expect((await call("POST", "/books/nope/restore")).status).toBe(422);
  });

  it("returns 409 WRITE_CONFLICT when the index write conflicts on every retry", async () => {
    s3.putFailure = (key) => (key === INDEX_KEY ? s3Error("PreconditionFailed", 412) : undefined);
    const res = await call("POST", `/books/${bookId}/hide`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "WRITE_CONFLICT",
      message: "Could not update the book shelf. Please try again.",
    });
    s3.putFailure = undefined;
    expect(s3.getJson<BookIndex>(INDEX_KEY)!.books[0]!.hidden).toBe(false);
  }, 10_000);

  it("a hidden book keeps its saved position and stays readable", async () => {
    await call("PUT", `/books/${bookId}/position`, { body: { wordIndex: 1, wpm: 300, wordsInFlash: 1 } });
    await call("POST", `/books/${bookId}/hide`);
    expect((await (await call("GET", `/books/${bookId}/position`)).json()).data.wordIndex).toBe(1);
    expect(s3.has(bookFile())).toBe(true);
  });
});
