import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

const mockGetSignedUrl = vi.fn();
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

import { mutateBookIndex, putBook, getBookMeta, putReadingPosition, setBookHidden } from "../book";
import { createBookUploadUrl, readTmpObject, headTmpObject, deleteTmpObject } from "../book-tmp-upload";
import { WriteConflictError } from "../errors";
import { s3Error } from "../../__tests__/in-memory-s3";
import type { Book } from "../../types/book";

const s3Mock = mockClient(S3Client);

const ENTRY = {
  bookId: "a".repeat(64),
  title: "T",
  author: "A",
  importedAt: "2026-12-18T00:00:00.000Z",
  totalWords: 3,
  hidden: false,
};

function getResponse(data: unknown, etag: string) {
  return { Body: { transformToString: async () => JSON.stringify(data) } as never, ETag: etag };
}

beforeEach(() => {
  s3Mock.reset();
  mockGetSignedUrl.mockReset();
});

describe("mutateBookIndex()", () => {
  it("creates a missing index with If-None-Match: * and Cache-Control: no-store", async () => {
    s3Mock.on(GetObjectCommand).rejects({ name: "NoSuchKey" });
    s3Mock.on(PutObjectCommand).resolves({});
    await mutateBookIndex((current) => ({ next: { books: [...current.books, ENTRY] }, result: null }));
    const input = s3Mock.commandCalls(PutObjectCommand)[0]!.args[0].input;
    expect(input).toMatchObject({
      Key: "content/books/index.json",
      IfNoneMatch: "*",
      CacheControl: "no-store",
      ContentType: "application/json",
    });
    expect(JSON.parse(input.Body as string)).toEqual({ books: [ENTRY] });
  });

  it("updates an existing index with If-Match and reads a missing hidden flag as false", async () => {
    const { hidden: _h, ...noFlag } = ENTRY;
    s3Mock.on(GetObjectCommand).resolves(getResponse({ books: [noFlag] }, '"e1"'));
    s3Mock.on(PutObjectCommand).resolves({});
    let seen = true;
    await mutateBookIndex((current) => {
      seen = current.books[0]!.hidden;
      return { next: current, result: null };
    });
    expect(seen).toBe(false);
    expect(s3Mock.commandCalls(PutObjectCommand)[0]!.args[0].input.IfMatch).toBe('"e1"');
  });

  it("does not write when the mutator returns next: null", async () => {
    s3Mock.on(GetObjectCommand).resolves(getResponse({ books: [ENTRY] }, '"e1"'));
    const result = await mutateBookIndex(() => ({ next: null, result: "noop" }));
    expect(result).toBe("noop");
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
  });

  it("retries on 412 with fresh data and succeeds", async () => {
    s3Mock
      .on(GetObjectCommand)
      .resolvesOnce(getResponse({ books: [] }, '"e1"'))
      .resolvesOnce(getResponse({ books: [ENTRY] }, '"e2"'));
    s3Mock.on(PutObjectCommand).rejectsOnce(s3Error("PreconditionFailed", 412)).resolves({});
    const seen: number[] = [];
    await mutateBookIndex((current) => {
      seen.push(current.books.length);
      return { next: current, result: null };
    });
    expect(seen).toEqual([0, 1]);
    expect(s3Mock.commandCalls(PutObjectCommand)[1]!.args[0].input.IfMatch).toBe('"e2"');
  });

  it("throws WriteConflictError after 4 attempts (3 retries)", async () => {
    s3Mock.on(GetObjectCommand).resolves(getResponse({ books: [] }, '"e1"'));
    s3Mock.on(PutObjectCommand).rejects(s3Error("PreconditionFailed", 412));
    await expect(mutateBookIndex((c) => ({ next: c, result: null }))).rejects.toBeInstanceOf(WriteConflictError);
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(4);
  }, 10_000);

  it("propagates non-412 errors immediately", async () => {
    s3Mock.on(GetObjectCommand).rejects({ name: "NoSuchKey" });
    s3Mock.on(PutObjectCommand).rejects(s3Error("InternalError", 500));
    await expect(mutateBookIndex((c) => ({ next: c, result: null }))).rejects.toThrow("InternalError");
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(1);
  });
});

describe("setBookHidden()", () => {
  it("reports not_found / unchanged / changed", async () => {
    s3Mock.on(GetObjectCommand).resolves(getResponse({ books: [ENTRY] }, '"e1"'));
    s3Mock.on(PutObjectCommand).resolves({});
    expect(await setBookHidden("f".repeat(64), true)).toBe("not_found");
    expect(await setBookHidden(ENTRY.bookId, false)).toBe("unchanged");
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
    expect(await setBookHidden(ENTRY.bookId, true)).toBe("changed");
    expect(JSON.parse(s3Mock.commandCalls(PutObjectCommand)[0]!.args[0].input.Body as string).books[0].hidden).toBe(true);
  });
});

describe("putBook() / getBookMeta()", () => {
  const book = { bookId: "a".repeat(64) } as Book;

  it("writes with If-None-Match: * and returns true", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    expect(await putBook(book)).toBe(true);
    expect(s3Mock.commandCalls(PutObjectCommand)[0]!.args[0].input).toMatchObject({
      Key: `content/books/${book.bookId}.json`,
      IfNoneMatch: "*",
    });
  });

  it("returns false (does not throw) when the book already exists (412)", async () => {
    s3Mock.on(PutObjectCommand).rejects(s3Error("PreconditionFailed", 412));
    expect(await putBook(book)).toBe(false);
  });

  it("rethrows other write errors", async () => {
    s3Mock.on(PutObjectCommand).rejects(s3Error("InternalError", 500));
    await expect(putBook(book)).rejects.toThrow("InternalError");
  });

  it("getBookMeta returns null when missing", async () => {
    s3Mock.on(GetObjectCommand).rejects({ name: "NoSuchKey" });
    expect(await getBookMeta("a".repeat(64))).toBeNull();
  });
});

describe("putReadingPosition()", () => {
  it("is an unconditional, no-store write under users/<userId>/reading/", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    await putReadingPosition("u1", {
      bookId: "a".repeat(64),
      wordIndex: 1,
      chapter: 0,
      wpm: 300,
      finished: false,
      updatedAt: "2026-12-18T00:00:00.000Z",
    });
    const input = s3Mock.commandCalls(PutObjectCommand)[0]!.args[0].input;
    expect(input.Key).toBe(`users/u1/reading/${"a".repeat(64)}.json`);
    expect(input.CacheControl).toBe("no-store");
    expect(input.IfMatch).toBeUndefined();
    expect(input.IfNoneMatch).toBeUndefined();
  });
});

describe("book tmp upload", () => {
  it("presigns a text/plain PUT for tmp/books/<uuid>.txt that expires in 5 minutes", async () => {
    mockGetSignedUrl.mockResolvedValue("https://example.com/signed");
    const { uploadUrl, key } = await createBookUploadUrl();
    expect(uploadUrl).toBe("https://example.com/signed");
    expect(key).toMatch(/^tmp\/books\/[0-9a-f-]{36}\.txt$/);
    const [, command, options] = mockGetSignedUrl.mock.calls[0]!;
    expect((command as { input: unknown }).input).toMatchObject({ Key: key, ContentType: "text/plain" });
    expect((options as { expiresIn: number }).expiresIn).toBe(300);
  });

  it("generates a distinct key per call", async () => {
    mockGetSignedUrl.mockResolvedValue("u");
    const a = await createBookUploadUrl();
    const b = await createBookUploadUrl();
    expect(a.key).not.toBe(b.key);
  });

  it("reads the whole object, reports size (null when missing), and deletes best-effort", async () => {
    s3Mock.on(GetObjectCommand).resolves({ Body: { transformToByteArray: async () => new Uint8Array([104, 105]) } as never });
    expect(Array.from(await readTmpObject("tmp/books/x.txt"))).toEqual([104, 105]);

    s3Mock.on(HeadObjectCommand).resolvesOnce({ ContentLength: 42 }).rejects({ name: "NotFound" });
    expect(await headTmpObject("tmp/books/x.txt")).toBe(42);
    expect(await headTmpObject("tmp/books/x.txt")).toBeNull();

    s3Mock.on(DeleteObjectCommand).rejects(new Error("denied"));
    await expect(deleteTmpObject("tmp/books/x.txt")).resolves.toBeUndefined();
  });
});
