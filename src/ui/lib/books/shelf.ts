import type { BookIndexEntry } from "./types";

export type ShelfView = "loading" | "error" | "empty" | "allHidden" | "noHidden" | "list";

/** FR 4 — which of the shelf's states applies. */
export function shelfView(args: {
  isLoading: boolean;
  isError: boolean;
  books: readonly BookIndexEntry[];
  showHidden: boolean;
}): ShelfView {
  const { isLoading, isError, books, showHidden } = args;
  if (isLoading) return "loading";
  if (isError) return "error";
  if (books.length === 0) return "empty";
  const visible = books.filter((b) => (b.hidden ?? false) === showHidden);
  if (visible.length > 0) return "list";
  return showHidden ? "noHidden" : "allHidden";
}

/** The rows for the current view: hidden and non-hidden are never mixed; newest import first. */
export function shelfRows(books: readonly BookIndexEntry[], showHidden: boolean): BookIndexEntry[] {
  return books
    .filter((b) => (b.hidden ?? false) === showHidden)
    .sort((a, b) => Date.parse(b.importedAt) - Date.parse(a.importedAt));
}
