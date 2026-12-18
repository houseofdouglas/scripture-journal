// @vitest-environment jsdom
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UserIndexEntry } from "../../../types";
import { EntryCard } from "../EntryCard";
import { EntryDayGroup } from "../EntryDayGroup";

const BOOK_ID = "a".repeat(64);
const BOOK_REF = `content/books/${BOOK_ID}.json`;

function entry(overrides: Partial<UserIndexEntry> = {}): UserIndexEntry {
  return {
    entryId: "2026-12-18_abc",
    date: "2026-12-18",
    contentRef: BOOK_REF,
    contentTitle: "Stored title",
    contentType: "book",
    projectId: "personal",
    snippet: "A line from the note",
    noteCount: 1,
    ...overrides,
  };
}

function renderWithClient(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("entry card book titles", () => {
  it("shows the book title loaded from the book JSON", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ title: "Pride and Prejudice" }),
    } as Response);

    renderWithClient(<EntryCard entry={entry()} date="2026-12-18" />);

    expect(await screen.findByRole("heading", { name: "Pride and Prejudice" })).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(`/${BOOK_REF}`);
    expect(screen.getByText("book")).toBeTruthy();
  });

  it("shows a book title that contains markup as text", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ title: "<script>alert(1)</script>" }),
    } as Response);

    const { container } = renderWithClient(<EntryCard entry={entry()} date="2026-12-18" />);

    expect(await screen.findByRole("heading", { name: "<script>alert(1)</script>" })).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
  });

  it("keeps the stored title when the book file cannot be loaded", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false } as Response);

    renderWithClient(<EntryCard entry={entry({ contentTitle: "Pride and Prejudice" })} date="2026-12-18" />);

    expect(await screen.findByRole("heading", { name: "Pride and Prejudice" })).toBeTruthy();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText(/not found/i)).toBeNull();
    expect(screen.queryByText(/couldn't/i)).toBeNull();
  });

  it("shows a stored article title without fetching the article", async () => {
    renderWithClient(
      <EntryCard
        entry={entry({
          contentType: "article",
          contentRef: `content/articles/${"b".repeat(64)}.json`,
          contentTitle: "A talk",
        })}
        date="2026-12-18"
      />
    );

    expect(screen.getByRole("heading", { name: "A talk" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("article")).toBeTruthy());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows the book title on a compact day row", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ title: "Emma" }),
    } as Response);

    renderWithClient(<EntryDayGroup date="2026-12-18" entries={[entry({ contentTitle: "Stored title" })]} />);

    expect(await screen.findByText("Emma")).toBeTruthy();
  });
});
