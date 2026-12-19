import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getBookPosition,
  getBookReadingPositions,
  hideBook,
  restoreBook,
} from "../api-client";
import type { Book, BookIndex, ReadingPosition } from "../books/types";

const BOOK_INDEX_URL = "/content/books/index.json";

/**
 * CloudFront's SPA fallback answers a missing S3 object with HTTP 200 and
 * `index.html`. That is the shelf's empty state, same as a raw 404.
 */
function isSpaFallback(res: Response): boolean {
  return (res.headers.get("content-type") ?? "").includes("text/html");
}

/** Index from the content cache; a missing object is the shelf's empty state. */
async function fetchBookIndex(): Promise<BookIndex> {
  const res = await fetch(BOOK_INDEX_URL);
  if (res.status === 404) return { books: [] };
  if (!res.ok) throw new Error(`Failed to load book index: HTTP ${res.status}`);
  if (isSpaFallback(res)) return { books: [] };
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    throw new Error("Failed to load book index: response was not valid JSON");
  }
  const books = (raw as { books?: unknown } | null)?.books;
  if (!Array.isArray(books)) throw new Error("Failed to load book index: unexpected shape");
  return { books: books as BookIndex["books"] };
}

export function useBookIndex() {
  return useQuery<BookIndex>({
    queryKey: ["books", "index"],
    queryFn: fetchBookIndex,
    staleTime: 0,
    retry: false,
  });
}

/** The signed-in user's saved positions for every book (shelf progress). */
export function useBookPositions() {
  return useQuery<ReadingPosition[]>({
    queryKey: ["books", "positions"],
    queryFn: getBookReadingPositions,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** One request for the whole book; `null` means the file does not exist. */
async function fetchBook(bookId: string): Promise<Book | null> {
  const res = await fetch(`/content/books/${bookId}.json`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load book: HTTP ${res.status}`);
  if (isSpaFallback(res)) return null;
  return (await res.json()) as Book;
}

export function useBook(bookId: string | undefined) {
  return useQuery<Book | null>({
    queryKey: ["books", "book", bookId],
    queryFn: () => fetchBook(bookId!),
    enabled: Boolean(bookId),
    staleTime: Infinity, // books are immutable
    retry: false,
  });
}

/** Never cached: a position saved on another device must show on the next load. */
export function useBookPosition(bookId: string | undefined) {
  return useQuery<ReadingPosition | null>({
    queryKey: ["books", "position", bookId],
    queryFn: () => getBookPosition(bookId!),
    enabled: Boolean(bookId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/**
 * Hide or restore. The mutation stays pending until the shelf data has been
 * refetched, so a row leaves the view only after the server confirms (FR 6).
 */
export function useSetBookHidden() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, { bookId: string; hidden: boolean }>({
    mutationFn: ({ bookId, hidden }) => (hidden ? hideBook(bookId) : restoreBook(bookId)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["books", "index"] }),
  });
}
