/**
 * Thin fetch wrapper that:
 * - Attaches `Authorization: Bearer <token>` from localStorage
 * - Parses JSON responses
 * - On 401 for a request that carried a token, clears the stored session and
 *   redirects to /login?return=<path>&expired=1. A 401 on a request sent
 *   without a token is not an expired session — it surfaces as an ApiError.
 */

import { clearStoredSession, loginUrl } from "./auth-context";
import type { ImportResult, ReadingPosition, UploadUrlResult } from "./books/types";

const BASE = "/api";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown
  ) {
    super(`API error ${status}`);
    this.name = "ApiError";
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<T> {
  const token = localStorage.getItem("jwt");

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : null,
  });

  const json: unknown = await response.json().catch(() => null);

  // 401 usually means the JWT expired/is invalid, but some endpoints (e.g.
  // POST /auth/password) also use 401 for a domain-specific error — those
  // carry their own error code and must reach the caller as an ApiError
  // instead of forcing a session-expired redirect (annotation spec / auth spec).
  // A 401 without a token means there was never a session to expire, so it
  // falls through to the ApiError below (auth spec FR-11a).
  const isSessionExpired =
    token !== null &&
    response.status === 401 &&
    (json as { error?: string } | null)?.error !== "WRONG_CURRENT_PASSWORD";

  if (isSessionExpired) {
    const returnPath = window.location.pathname + window.location.search;
    clearStoredSession();
    window.location.href = loginUrl(returnPath, { expired: true });
    // Return a never-resolving promise — navigation is in progress
    return new Promise(() => {});
  }

  if (!response.ok) {
    throw new ApiError(response.status, json);
  }

  return json as T;
}

export const apiClient = {
  post: <T>(path: string, body: unknown) => request<T>("POST", path, body),
  get: <T>(path: string) => request<T>("GET", path),
};

// ---------------------------------------------------------------------------
// Books (spec: book-rsvp-reader). Reading positions go through the API, never
// the content cache (ADR 2026-12-18).
// ---------------------------------------------------------------------------

export async function getBookUploadUrl(): Promise<UploadUrlResult> {
  const res = await request<{ data: UploadUrlResult }>("POST", "/books/import/upload-url");
  return res.data;
}

/** PUTs the file straight to temporary storage; the file never passes through the API. */
export async function uploadBookFile(uploadUrl: string, file: File): Promise<void> {
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "text/plain" },
    body: file,
  });
  if (!response.ok) {
    throw new Error(`Book upload failed: HTTP ${response.status}`);
  }
}

export async function importBook(key: string, fileName: string): Promise<ImportResult> {
  const res = await request<{ data: ImportResult }>("POST", "/books/import", { key, fileName });
  return res.data;
}

export async function getBookReadingPositions(): Promise<ReadingPosition[]> {
  const res = await request<{ data: { positions: ReadingPosition[] } }>("GET", "/books/reading");
  return res.data.positions;
}

/** `null` is a confirmed absence: the user has no saved position for the book. */
export async function getBookPosition(bookId: string): Promise<ReadingPosition | null> {
  const res = await request<{ data: ReadingPosition | null }>("GET", `/books/${bookId}/position`);
  return res.data;
}

export async function putBookPosition(
  bookId: string,
  body: { wordIndex: number; wpm: number; wordsInFlash: number }
): Promise<ReadingPosition> {
  const res = await request<{ data: ReadingPosition }>("PUT", `/books/${bookId}/position`, body);
  return res.data;
}

export async function hideBook(bookId: string): Promise<void> {
  await request<unknown>("POST", `/books/${bookId}/hide`);
}

export async function restoreBook(bookId: string): Promise<void> {
  await request<unknown>("POST", `/books/${bookId}/restore`);
}
