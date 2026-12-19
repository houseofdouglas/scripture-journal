import crypto from "crypto";
import { PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3 } from "./s3-client";
import { env } from "../config/env";
import { buildBookTmpKey } from "../types/book";

// Existence/size check and best-effort delete are identical for every tmp/ upload.
export { headTmpObject, deleteTmpObject } from "./tmp-upload";

const UPLOAD_URL_EXPIRY_SECONDS = 5 * 60;

/**
 * Generate a presigned S3 PUT URL for a fresh `tmp/books/<uuid>.txt` key,
 * scoped to `Content-Type: text/plain` so the URL cannot be used to upload
 * other content types. Expires after 5 minutes.
 */
export async function createBookUploadUrl(): Promise<{ uploadUrl: string; key: string }> {
  const key = buildBookTmpKey(crypto.randomUUID());
  const command = new PutObjectCommand({
    Bucket: env.BUCKET_NAME,
    Key: key,
    ContentType: "text/plain",
  });
  const uploadUrl = await getSignedUrl(s3, command, { expiresIn: UPLOAD_URL_EXPIRY_SECONDS });
  return { uploadUrl, key };
}

/** Read the whole temporary object as raw bytes. */
export async function readTmpObject(key: string): Promise<Uint8Array> {
  const response = await s3.send(new GetObjectCommand({ Bucket: env.BUCKET_NAME, Key: key }));
  return (await response.Body?.transformToByteArray()) ?? new Uint8Array();
}
