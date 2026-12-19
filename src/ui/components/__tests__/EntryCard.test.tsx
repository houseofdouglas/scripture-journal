// @vitest-environment jsdom
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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

function renderCard(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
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
  it("shows the stored book title without downloading the book", () => {
    renderCard(<EntryCard entry={entry({ contentTitle: "Pride and Prejudice" })} date="2026-12-18" />);

    expect(screen.getByRole("heading", { name: "Pride and Prejudice" })).toBeTruthy();
    expect(screen.getByText("book")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows a book title that contains markup as text", () => {
    const { container } = renderCard(
      <EntryCard entry={entry({ contentTitle: "<script>alert(1)</script>" })} date="2026-12-18" />
    );

    expect(screen.getByRole("heading", { name: "<script>alert(1)</script>" })).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows a stored article title without fetching the article", () => {
    renderCard(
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
    expect(screen.getByText("article")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows the stored book title on a compact day row without downloading the book", () => {
    renderCard(<EntryDayGroup date="2026-12-18" entries={[entry({ contentTitle: "Emma" })]} />);

    expect(screen.getByText("Emma")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
