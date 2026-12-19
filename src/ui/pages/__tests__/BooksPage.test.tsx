// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../lib/queries/books", () => ({
  useBookIndex: vi.fn(),
  useBookPositions: vi.fn(),
  useSetBookHidden: vi.fn(),
}));

import * as bookQueries from "../../lib/queries/books";
import { BooksPage } from "../BooksPage";

const mockIndex = vi.mocked(bookQueries.useBookIndex);
const mockPositions = vi.mocked(bookQueries.useBookPositions);
const mockSetHidden = vi.mocked(bookQueries.useSetBookHidden);

const A = "a".repeat(64);
const B = "b".repeat(64);
const entry = (bookId: string, title: string, extra: Record<string, unknown> = {}) => ({
  bookId,
  title,
  author: "Jane Author",
  importedAt: "2026-12-01T00:00:00.000Z",
  totalWords: 1000,
  ...extra,
});

function setQueries(opts: {
  books?: ReturnType<typeof entry>[];
  loading?: boolean;
  error?: boolean;
  positions?: unknown[];
}) {
  mockIndex.mockReturnValue({
    data: opts.loading || opts.error ? undefined : { books: opts.books ?? [] },
    isLoading: Boolean(opts.loading),
    isError: Boolean(opts.error),
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof bookQueries.useBookIndex>);
  mockPositions.mockReturnValue({
    data: opts.positions ?? [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof bookQueries.useBookPositions>);
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BooksPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mockSetHidden.mockReturnValue({ mutate: vi.fn() } as unknown as ReturnType<typeof bookQueries.useSetBookHidden>);
});
afterEach(cleanup);

describe("BooksPage states (FR 4)", () => {
  it("shows Loading books… while loading", () => {
    setQueries({ loading: true });
    renderPage();
    expect(screen.getByText("Loading books…")).toBeTruthy();
  });

  it("shows the empty state with a single Add a book button", () => {
    setQueries({ books: [] });
    renderPage();
    expect(screen.getByText("No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add a book" })).toHaveLength(1);
  });

  it("shows the all-hidden copy, not the empty copy, and keeps Add a book", () => {
    setQueries({ books: [entry(A, "Emma", { hidden: true })] });
    renderPage();
    expect(screen.getByText("All your books are hidden. Turn on Show hidden to see them.")).toBeTruthy();
    expect(screen.queryByText(/No books yet/)).toBeNull();
    expect(screen.getByRole("button", { name: "Add a book" })).toBeTruthy();
  });

  it("shows the load failure with Retry", () => {
    setQueries({ error: true });
    renderPage();
    expect(screen.getByText("Couldn't load your books.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("shows No hidden books. when Show hidden is on and nothing is hidden", () => {
    setQueries({ books: [entry(A, "Emma")] });
    renderPage();
    fireEvent.click(screen.getByLabelText("Show hidden"));
    expect(screen.getByText("No hidden books.")).toBeTruthy();
  });
});

describe("BooksPage rows", () => {
  it("shows title link, author and progress labels, newest first", () => {
    setQueries({
      books: [
        entry(A, "Older", { importedAt: "2026-01-01T00:00:00.000Z" }),
        entry(B, "Newer"),
      ],
      positions: [{ bookId: B, wordIndex: 370, chapter: 0, wpm: 300, finished: false, updatedAt: "x" }],
    });
    renderPage();
    const links = screen.getAllByRole("link").map((l) => l.textContent);
    expect(links).toEqual(["Newer", "Older"]);
    expect(screen.getByRole("link", { name: "Newer" }).getAttribute("href")).toBe(`/books/${B}`);
    expect(screen.getAllByTestId("progress").map((p) => p.textContent)).toEqual(["37% read", "Not started"]);
  });

  it("offers Hide from shelf by default and Restore to shelf in the hidden view", () => {
    setQueries({ books: [entry(A, "Emma"), entry(B, "Hidden One", { hidden: true })] });
    renderPage();
    expect(screen.getByRole("button", { name: "Hide from shelf" })).toBeTruthy();
    expect(screen.queryByText("Hidden One")).toBeNull();
    fireEvent.click(screen.getByLabelText("Show hidden"));
    expect(screen.getByRole("button", { name: "Restore to shelf" })).toBeTruthy();
    expect(screen.queryByText("Emma")).toBeNull();
  });

  it("shows a one-shot notice left by a redirect", () => {
    sessionStorage.setItem("booksNotice", "This book is no longer on the shelf.");
    setQueries({ books: [entry(A, "Emma")] });
    renderPage();
    expect(screen.getByText("This book is no longer on the shelf.")).toBeTruthy();
    expect(sessionStorage.getItem("booksNotice")).toBeNull();
  });
});
