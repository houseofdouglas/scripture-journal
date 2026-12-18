import { useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { BookReader } from "../components/BookReader";
import { useAuth } from "../lib/auth-context";
import { COPY } from "../lib/books/copy";
import { parseParagraphParam } from "../lib/books/rsvp";
import { useBook, useBookPosition } from "../lib/queries/books";

const LINK_BTN =
  "rounded-md border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700";

function Failure({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <p className="text-gray-600 dark:text-gray-400">{message}</p>
      <div className="flex gap-3">
        {onRetry && (
          <button type="button" onClick={onRetry} className={LINK_BTN}>
            Retry
          </button>
        )}
        <Link to="/books" className={LINK_BTN}>
          Back to Books
        </Link>
      </div>
    </div>
  );
}

/** `/books/:bookId` — loads the book and the saved position in parallel, then opens the reader (FR 28–29). */
export function BookReaderPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const book = useBook(bookId);
  const position = useBookPosition(bookId);
  const [dismissedNotice, setDismissedNotice] = useState(false);

  if (book.isLoading || (book.data !== null && book.data !== undefined && position.isLoading)) {
    return <p className="py-16 text-center text-gray-500 dark:text-gray-400">{COPY.loadingBook}</p>;
  }
  if (book.isError) {
    return <Failure message={COPY.bookLoadFailed} onRetry={() => void book.refetch()} />;
  }
  if (book.data === null || book.data === undefined) {
    return <Failure message={COPY.bookNotFound} />;
  }
  if (position.isError) {
    return <Failure message={COPY.positionLoadFailed} onRetry={() => void position.refetch()} />;
  }
  if (position.data === undefined) {
    return <p className="py-16 text-center text-gray-500 dark:text-gray-400">{COPY.loadingBook}</p>;
  }

  const notice = (location.state as { notice?: string } | null)?.notice ?? null;

  return (
    <BookReader
      key={book.data.bookId}
      book={book.data}
      saved={position.data}
      userId={user?.userId}
      paragraphParam={parseParagraphParam(searchParams.get("paragraph"), book.data.paragraphs.length)}
      notice={dismissedNotice ? null : notice}
      onDismissNotice={() => setDismissedNotice(true)}
      onBookGone={() => navigate("/books")}
    />
  );
}
