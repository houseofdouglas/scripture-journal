import { bookIdFromContentRef } from "../../types";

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
