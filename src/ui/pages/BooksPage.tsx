import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useBookIndex, useBookPositions, useSetBookHidden } from "../lib/queries/books";
import { importBookFile, peekExpiredImportNotice, clearImportPending } from "../lib/books/import";
import { COPY, duplicateNotice } from "../lib/books/copy";
import { progressLabel } from "../lib/books/progress";
import { shelfRows, shelfView } from "../lib/books/shelf";
import { NOTICE_KEY } from "../lib/books/local-copy";
import type { BookIndexEntry, ReadingPosition } from "../lib/books/types";

const BTN =
  "rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700";
const PRIMARY = "rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";
const STRIP =
  "mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300";

/** One-shot notice left by a redirect (a 404 on save, or an import cut off by session expiry). Read-only, so StrictMode's double invocation is harmless. */
function peekNotice(): string | null {
  try {
    const notice = sessionStorage.getItem(NOTICE_KEY);
    if (notice) return notice;
  } catch {
    // ignore
  }
  return peekExpiredImportNotice() ? COPY.sessionExpired : null;
}

function clearNotices(): void {
  try {
    sessionStorage.removeItem(NOTICE_KEY);
  } catch {
    // ignore
  }
  clearImportPending();
}

export function BooksPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const index = useBookIndex();
  const positions = useBookPositions();
  const setHidden = useSetBookHidden();
  const fileInput = useRef<HTMLInputElement>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(peekNotice);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(clearNotices, []);

  const books = index.data?.books ?? [];
  const view = shelfView({
    isLoading: index.isLoading || positions.isLoading,
    isError: index.isError || positions.isError,
    books,
    showHidden,
  });

  const positionById = new Map<string, ReadingPosition>((positions.data ?? []).map((p) => [p.bookId, p]));

  async function handleFile(file: File) {
    setImportError(null);
    setNotice(null);
    setImporting(true);
    const outcome = await importBookFile(file);
    setImporting(false);
    if (!outcome.ok) {
      setImportError(outcome.message);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["books"] });
    const { result } = outcome;
    navigate(`/books/${result.bookId}`, {
      state:
        result.status === "DUPLICATE"
          ? { notice: duplicateNotice(result.restored, result.hasSavedPosition) }
          : undefined,
    });
  }

  function handleHide(book: BookIndexEntry) {
    setActionError(null);
    setBusyId(book.bookId);
    const hide = !(book.hidden ?? false);
    setHidden.mutate(
      { bookId: book.bookId, hidden: hide },
      {
        onError: () => setActionError(hide ? COPY.hideFailed : COPY.restoreFailed),
        onSettled: () => setBusyId(null),
      }
    );
  }

  const addButton = (
    <button
      type="button"
      onClick={() => fileInput.current?.click()}
      disabled={importing}
      className={PRIMARY}
    >
      Add a book
    </button>
  );

  if (view === "loading") {
    return <p className="py-16 text-center text-gray-500 dark:text-gray-400">{COPY.loadingBooks}</p>;
  }

  if (view === "error") {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-gray-600 dark:text-gray-400">{COPY.loadFailed}</p>
        <button
          type="button"
          onClick={() => {
            void index.refetch();
            void positions.refetch();
          }}
          className={BTN}
        >
          Retry
        </button>
      </div>
    );
  }

  const rows = shelfRows(books, showHidden);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">Books</h1>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
            <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
            Show hidden
          </label>
          {view !== "empty" && addButton}
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept=".txt,text/plain"
        className="hidden"
        aria-label="Choose a book file"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow choosing the same file again
          if (file) void handleFile(file);
        }}
      />

      {importing && <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">{COPY.importing}</p>}
      {importError && <p className={STRIP}>{importError}</p>}
      {actionError && <p className={STRIP}>{actionError}</p>}
      {notice && (
        <p className="mb-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
          {notice}
        </p>
      )}

      {view === "empty" && (
        <div className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="text-gray-600 dark:text-gray-400">{COPY.emptyShelf}</p>
          {addButton}
        </div>
      )}
      {view === "allHidden" && <p className="text-gray-600 dark:text-gray-400">{COPY.allHidden}</p>}
      {view === "noHidden" && <p className="text-gray-600 dark:text-gray-400">{COPY.noHidden}</p>}

      {view === "list" && (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-900">
          {rows.map((book) => (
            <li key={book.bookId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <Link
                  id={`book-title-${book.bookId}`}
                  to={`/books/${book.bookId}`}
                  className="block truncate text-base font-medium text-gray-900 hover:underline dark:text-gray-100"
                >
                  {book.title}
                </Link>
                <p className="truncate text-sm text-gray-500 dark:text-gray-400">{book.author}</p>
              </div>
              <div className="flex items-center gap-4">
                <span className="text-sm text-gray-700 dark:text-gray-300" data-testid="progress">
                  {progressLabel(positionById.get(book.bookId), book.totalWords)}
                </span>
                <button
                  type="button"
                  aria-describedby={`book-title-${book.bookId}`}
                  disabled={busyId === book.bookId}
                  onClick={() => handleHide(book)}
                  className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                  {showHidden ? "Restore to shelf" : "Hide from shelf"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
