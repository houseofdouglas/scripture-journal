import { apiClient } from "./api-client";
import type { AnnotateResponse } from "../../types";

/**
 * Book notes post to the existing `POST /entries/annotate` with
 * `contentType: "book"` (spec FR 44). The shared annotation types do not know
 * "book" yet, so this module owns a local payload type rather than widening
 * them.
 */
export interface BookAnnotatePayload {
  date: string;
  contentRef: string;
  contentTitle: string;
  contentType: "book";
  projectId: string;
  /** The paragraph `index`, 0-based across the whole book. */
  blockId: number;
  text: string;
}

export function bookContentRef(bookId: string): string {
  return `content/books/${bookId}.json`;
}

export function postBookNote(payload: BookAnnotatePayload): Promise<AnnotateResponse> {
  return apiClient.post<AnnotateResponse>("/entries/annotate", payload);
}

export interface BookNote {
  blockId: number;
  text: string;
  createdAt: string;
}

/**
 * Today's notes for a book, read like any other entry (content cache). Parsed
 * loosely: the shared journal-entry schema predates the "book" content type.
 * Returns [] when there is no entry yet or it cannot be read.
 */
export async function fetchTodaysBookNotes(userId: string, entryId: string): Promise<BookNote[]> {
  try {
    const res = await fetch(`/users/${userId}/entries/${entryId}.json`);
    if (!res.ok) return [];
    const entry = (await res.json()) as { annotations?: unknown };
    if (!Array.isArray(entry.annotations)) return [];
    return entry.annotations
      .filter(
        (a): a is BookNote =>
          typeof a === "object" &&
          a !== null &&
          typeof (a as BookNote).blockId === "number" &&
          typeof (a as BookNote).text === "string" &&
          typeof (a as BookNote).createdAt === "string"
      )
      .map((a) => ({ blockId: a.blockId, text: a.text, createdAt: a.createdAt }));
  } catch {
    return []; // never log note text
  }
}
