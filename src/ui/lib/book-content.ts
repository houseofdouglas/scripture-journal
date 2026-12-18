import { useQuery } from "@tanstack/react-query";
import { bookIdFromContentRef, type ContentType } from "../../types";

/** Live reader route for a book note, or null when `contentRef` is not a book key. */
export function bookReaderPath(contentRef: string): string | null {
  const bookId = bookIdFromContentRef(contentRef);
  return bookId === null ? null : `/books/${bookId}`;
}

/** Reader route opened on a paragraph. `blockId` is the 0-based paragraph index. */
export function bookParagraphPath(contentRef: string, blockId: number): string | null {
  const base = bookReaderPath(contentRef);
  return base === null ? null : `${base}?paragraph=${blockId}`;
}

/** Title from a book file. Empty and non-string titles are treated as missing. */
export function titleFromBookJson(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("title" in data)) return null;
  const title = (data as { title: unknown }).title;
  if (typeof title !== "string") return null;
  const trimmed = title.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function fetchBookTitle(contentRef: string): Promise<string | null> {
  const res = await fetch(`/${contentRef}`);
  if (!res.ok) return null;
  try {
    return titleFromBookJson(await res.json());
  } catch {
    return null;
  }
}

/**
 * Title shown on an entry card or compact row.
 * Scripture and article cards use the title stored on the entry.
 * A book card reads `title` from the book JSON at `contentRef`. If that read
 * fails, the stored title is kept and no extra error copy is shown.
 */
export function useDisplayedContentTitle(entry: {
  contentType: ContentType;
  contentRef: string;
  contentTitle: string;
}): string {
  const canLoad = entry.contentType === "book" && bookIdFromContentRef(entry.contentRef) !== null;
  const query = useQuery({
    queryKey: ["book-title", entry.contentRef],
    queryFn: () => fetchBookTitle(entry.contentRef),
    enabled: canLoad,
    staleTime: Infinity,
  });
  if (!canLoad) return entry.contentTitle;
  return query.data ?? entry.contentTitle;
}
