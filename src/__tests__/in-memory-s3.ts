import { mockClient } from "aws-sdk-client-mock";
import {
  S3Client,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";

interface StoredObject {
  bytes: Uint8Array;
  etag: string;
  cacheControl?: string | undefined;
}

export function s3Error(name: string, status: number): Error {
  const err = new Error(name) as Error & { $metadata: { httpStatusCode: number } };
  err.name = name;
  err.$metadata = { httpStatusCode: status };
  return err;
}

/**
 * A stateful in-memory S3 for tests: honours If-Match / If-None-Match (412),
 * records every PUT, and supports Get/Head/Put/Delete/ListObjectsV2.
 */
export class InMemoryS3 {
  readonly objects = new Map<string, StoredObject>();
  readonly puts: Array<{ key: string; cacheControl?: string | undefined }> = [];
  readonly deletes: string[] = [];
  /** Return an error to make a PUT to `key` fail (checked before the conditional headers). */
  putFailure: ((key: string) => Error | undefined) | undefined;
  private counter = 0;

  constructor() {
    const mock = mockClient(S3Client);
    mock.on(GetObjectCommand).callsFake(async (input: { Key: string }) => {
      const obj = this.objects.get(input.Key);
      if (!obj) throw s3Error("NoSuchKey", 404);
      return {
        Body: {
          transformToString: async () => Buffer.from(obj.bytes).toString("utf-8"),
          transformToByteArray: async () => obj.bytes,
        } as never,
        ETag: obj.etag,
        ContentLength: obj.bytes.length,
      };
    });
    mock.on(HeadObjectCommand).callsFake(async (input: { Key: string }) => {
      const obj = this.objects.get(input.Key);
      if (!obj) throw s3Error("NotFound", 404);
      return { ETag: obj.etag, ContentLength: obj.bytes.length };
    });
    mock
      .on(PutObjectCommand)
      .callsFake(
        async (input: {
          Key: string;
          Body: string | Uint8Array;
          IfMatch?: string;
          IfNoneMatch?: string;
          CacheControl?: string;
        }) => {
          const failure = this.putFailure?.(input.Key);
          if (failure) throw failure;
          const existing = this.objects.get(input.Key);
          if (input.IfNoneMatch === "*" && existing) throw s3Error("PreconditionFailed", 412);
          if (input.IfMatch && existing?.etag !== input.IfMatch) throw s3Error("PreconditionFailed", 412);
          const bytes =
            typeof input.Body === "string" ? new TextEncoder().encode(input.Body) : input.Body;
          this.puts.push({ key: input.Key, cacheControl: input.CacheControl });
          this.objects.set(input.Key, {
            bytes,
            etag: `"etag-${++this.counter}"`,
            cacheControl: input.CacheControl,
          });
          return {};
        }
      );
    mock.on(DeleteObjectCommand).callsFake(async (input: { Key: string }) => {
      this.deletes.push(input.Key);
      this.objects.delete(input.Key);
      return {};
    });
    mock.on(ListObjectsV2Command).callsFake(async (input: { Prefix?: string }) => ({
      Contents: [...this.objects.keys()]
        .filter((k) => k.startsWith(input.Prefix ?? ""))
        .map((Key) => ({ Key })),
      IsTruncated: false,
    }));
  }

  /** Store raw bytes (e.g. an uploaded temp file). */
  putBytes(key: string, bytes: Uint8Array): void {
    this.objects.set(key, { bytes, etag: `"etag-${++this.counter}"` });
  }

  putText(key: string, text: string): void {
    this.putBytes(key, new TextEncoder().encode(text));
  }

  putJson(key: string, data: unknown): void {
    this.putText(key, JSON.stringify(data));
  }

  getJson<T>(key: string): T | null {
    const obj = this.objects.get(key);
    return obj ? (JSON.parse(Buffer.from(obj.bytes).toString("utf-8")) as T) : null;
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  keysWithPrefix(prefix: string): string[] {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }

  putsTo(key: string): number {
    return this.puts.filter((p) => p.key === key).length;
  }
}
