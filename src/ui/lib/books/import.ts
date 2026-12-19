import { getBookUploadUrl, importBook, uploadBookFile } from "../api-client";
import { COPY, MAX_BOOK_BYTES } from "./copy";
import { importErrorMessage } from "./import-errors";
import { IMPORT_PENDING_KEY } from "./local-copy";
import type { ImportResult } from "./types";

export type ImportOutcome = { ok: true; result: ImportResult } | { ok: false; message: string };

/**
 * FR 7–13: size check, upload URL, direct upload, then the import step. Never
 * throws; failures come back as the exact strip copy. A 401 makes the API
 * client redirect to login and this promise never settles — the pending flag
 * lets the shelf explain what happened after sign-in.
 */
export async function importBookFile(file: File): Promise<ImportOutcome> {
  if (file.size > MAX_BOOK_BYTES) return { ok: false, message: COPY.tooLarge };

  setPending(true);
  try {
    let key: string;
    try {
      const upload = await getBookUploadUrl();
      key = upload.key;
      await uploadBookFile(upload.uploadUrl, file);
    } catch (err) {
      return { ok: false, message: importErrorMessage(err, "upload") };
    }
    try {
      return { ok: true, result: await importBook(key, file.name) };
    } catch (err) {
      return { ok: false, message: importErrorMessage(err, "import") };
    }
  } finally {
    setPending(false);
  }
}

function setPending(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(IMPORT_PENDING_KEY, String(Date.now()));
    else sessionStorage.removeItem(IMPORT_PENDING_KEY);
  } catch {
    // ignore
  }
}

/** True if an import was abandoned by a session-expiry redirect within the last hour. Pure read: safe under StrictMode. */
export function peekExpiredImportNotice(): boolean {
  try {
    const raw = sessionStorage.getItem(IMPORT_PENDING_KEY);
    return raw !== null && Date.now() - Number(raw) < 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export function clearImportPending(): void {
  setPending(false);
}
