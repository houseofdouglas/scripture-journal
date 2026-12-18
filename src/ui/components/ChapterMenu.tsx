import { useState } from "react";
import type { BookChapter } from "../lib/books/types";

interface Props {
  chapters: readonly BookChapter[];
  currentIndex: number;
  disabled?: boolean;
  onChoose: (chapterIndex: number) => void;
}

/** FR 41 — a disclosure listing every chapter by title, marking the current one. */
export function ChapterMenu({ chapters, currentIndex, disabled = false, onChoose }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        aria-controls="chapter-list"
        className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
      >
        Chapters
      </button>
      {open && !disabled && (
        <ul
          id="chapter-list"
          className="absolute left-0 z-20 mt-1 max-h-72 w-72 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-md dark:border-gray-700 dark:bg-gray-900"
        >
          {chapters.map((c) => {
            const current = c.index === currentIndex;
            return (
              <li key={c.index}>
                <button
                  type="button"
                  aria-current={current ? "true" : undefined}
                  onClick={() => {
                    onChoose(c.index);
                    setOpen(false);
                  }}
                  className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-800 ${
                    current ? "font-bold text-gray-900 dark:text-gray-100" : "text-gray-700 dark:text-gray-300"
                  }`}
                >
                  {current ? "✓ " : ""}
                  {c.title}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
