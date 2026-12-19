import { useEffect } from "react";
import { Link } from "react-router-dom";
import { FlashDisplay } from "./FlashDisplay";
import { PauseParagraph } from "./PauseParagraph";
import { ChapterMenu } from "./ChapterMenu";
import { useRsvpReader } from "../hooks/useRsvpReader";
import { useBookNotes } from "../hooks/useBookNotes";
import { COPY, endOfBook } from "../lib/books/copy";
import { progressLabel } from "../lib/books/progress";
import { MAX_WPM, MIN_WPM, chapterOfWord, paragraphOfWord } from "../lib/books/rsvp";
import type { Book, ReadingPosition } from "../lib/books/types";

interface Props {
  book: Book;
  saved: ReadingPosition | null;
  userId: string | undefined;
  paragraphParam: number | null;
  /** One-shot notice such as the duplicate-import message. */
  notice: string | null;
  onDismissNotice: () => void;
  onBookGone: () => void;
}

/** True when a keyboard shortcut must not fire because the focus is on an interactive element. */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, button, a, [role='button'], [contenteditable='true']") !== null
  );
}

const BTN =
  "rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700";

export function BookReader({ book, saved, userId, paragraphParam, notice, onDismissNotice, onBookGone }: Props) {
  const reader = useRsvpReader({ book, saved, userId, paragraphParam, onBookGone });
  const notes = useBookNotes(book.bookId, book.title);
  const editorOpen = notes.openBlockId !== null;
  const { playing, wordIndex, play, pause, nextWord, previousWord } = reader;
  const lastWord = book.totalWords - 1;

  // FR 42 — Space toggles, arrows step while paused; never from a field, button or link.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isInteractiveTarget(e.target)) return;
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (playing) pause();
        else if (!editorOpen) play();
      } else if (!playing && !editorOpen) {
        if (e.key === "ArrowRight" && wordIndex < lastWord) {
          e.preventDefault();
          nextWord();
        } else if (e.key === "ArrowLeft" && wordIndex > 0) {
          e.preventDefault();
          previousWord();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [playing, editorOpen, wordIndex, lastWord, play, pause, nextWord, previousWord]);

  const paragraph = paragraphOfWord(book.paragraphs, wordIndex);
  const chapter = chapterOfWord(book.chapters, wordIndex);
  const label = reader.started
    ? progressLabel({ wordIndex, finished: wordIndex + reader.flashSize >= book.totalWords }, book.totalWords)
    : COPY.notStarted;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4">
        <Link to="/books" className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200">
          ← Books
        </Link>
      </div>

      <header className="mb-4">
        <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100" style={{ fontFamily: "Georgia, serif" }}>
          {book.title}
        </h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">{book.author}</p>
        <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">
          <span data-testid="chapter-title">{chapter.title}</span>
          {" · "}
          <span data-testid="progress-label">{label}</span>
          {reader.saving && (
            <span data-testid="saving" className="ml-2 text-xs text-gray-500 dark:text-gray-400">
              {COPY.saving}
            </span>
          )}
        </p>
        {reader.saveFailed && (
          <p
            role="status"
            className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          >
            {COPY.saveFailed}
          </p>
        )}
        {reader.syncingFromDevice && (
          <p className="mt-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
            {COPY.openedFromDevice}
          </p>
        )}
        {notice && (
          <p className="mt-2 flex items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
            <span>{notice}</span>
            <button type="button" onClick={onDismissNotice} className="text-xs underline hover:no-underline">
              Dismiss
            </button>
          </p>
        )}
      </header>

      <FlashDisplay words={reader.flashWords} />

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Reader controls">
        <button type="button" onClick={playing ? pause : play} disabled={!playing && editorOpen} className={BTN}>
          {playing ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={previousWord} disabled={playing || wordIndex === 0 || editorOpen} className={BTN}>
          Previous word
        </button>
        <button type="button" onClick={nextWord} disabled={playing || wordIndex >= lastWord || editorOpen} className={BTN}>
          Next word
        </button>
        <button type="button" onClick={reader.backSentence} disabled={editorOpen} className={BTN}>
          Back one sentence
        </button>
        <ChapterMenu
          chapters={book.chapters}
          currentIndex={chapter.index}
          disabled={editorOpen}
          onChoose={reader.jumpToChapter}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
        <button type="button" onClick={reader.slower} disabled={reader.wpm <= MIN_WPM} className={BTN}>
          Slower
        </button>
        <span data-testid="wpm" className="min-w-[5rem] text-center tabular-nums">
          {reader.wpm} wpm
        </span>
        <button type="button" onClick={reader.faster} disabled={reader.wpm >= MAX_WPM} className={BTN}>
          Faster
        </button>
        <label className="ml-3 flex items-center gap-2">
          Words at a time
          <select
            value={reader.wordsAtATime}
            onChange={(e) => reader.setWordsAtATime(Number(e.target.value))}
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-gray-800"
          >
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      {editorOpen && <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{COPY.finishNoteFirst}</p>}

      {reader.ended && !playing && (
        <p className="mt-4 text-sm font-medium text-gray-800 dark:text-gray-200">{endOfBook(book.title)}</p>
      )}

      {!playing && (
        <section aria-label="Current paragraph" className="mt-6">
          <PauseParagraph
            paragraph={paragraph}
            localWord={wordIndex - paragraph.firstWord}
            notes={notes.notes}
            editor={{
              openBlockId: notes.openBlockId,
              text: notes.editorText,
              isSaving: notes.isSaving,
              errorMessage: notes.errorMessage,
              onOpen: notes.openEditor,
              onClose: notes.closeEditor,
              onTextChange: notes.setText,
              onSave: () => void notes.save(),
            }}
          />
        </section>
      )}
    </div>
  );
}
