import { AnnotationEditor } from "./AnnotationEditor";
import { SavedAnnotationDisplay } from "./SavedAnnotation";
import { segmentParagraph } from "../lib/books/rsvp";
import type { BookParagraph } from "../lib/books/types";
import type { BookNote } from "../lib/book-notes";

interface Props {
  paragraph: BookParagraph;
  /** 0-based index of the current word within this paragraph. */
  localWord: number;
  notes: BookNote[];
  editor: {
    openBlockId: number | null;
    text: string;
    isSaving: boolean;
    errorMessage: string | null;
    onOpen: (blockId: number) => void;
    onClose: () => void;
    onTextChange: (text: string) => void;
    onSave: () => void;
  };
}

/** The paused view: the paragraph around the current word, plus the add-note control (FR 43–45). */
export function PauseParagraph({ paragraph, localWord, notes, editor }: Props) {
  const { before, current, after } = segmentParagraph(paragraph.text, localWord);
  const mine = notes.filter((n) => n.blockId === paragraph.index);
  const editing = editor.openBlockId === paragraph.index;

  return (
    <div data-testid="pause-paragraph" data-paragraph-index={paragraph.index} className="flex gap-3">
      <div className="flex w-8 shrink-0 flex-col items-center gap-1 pt-1">
        <span className="select-none text-xs font-semibold tabular-nums text-gray-400 dark:text-gray-500">
          {paragraph.index + 1}
        </span>
        {editor.openBlockId === null && (
          <button
            type="button"
            onClick={() => editor.onOpen(paragraph.index)}
            aria-label="Add note"
            title="Add note"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-100 hover:bg-sky-200 dark:bg-sky-900 dark:hover:bg-sky-800"
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <line x1="10" y1="3" x2="10" y2="17" stroke="#3b82f6" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="3" y1="10" x2="17" y2="10" stroke="#3b82f6" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1 break-words">
        <p
          className="whitespace-pre-wrap leading-relaxed text-gray-900 dark:text-gray-100"
          style={{ fontFamily: "Georgia, serif" }}
        >
          {before}
          {current && (
            <mark
              aria-current="true"
              className="rounded bg-yellow-200 px-0.5 font-bold text-gray-900 underline decoration-2 underline-offset-4 dark:bg-yellow-700 dark:text-gray-50"
            >
              {current}
            </mark>
          )}
          {after}
        </p>

        {editing && (
          <AnnotationEditor
            text={editor.text}
            isSaving={editor.isSaving}
            errorMessage={editor.errorMessage}
            onChange={editor.onTextChange}
            onSave={editor.onSave}
            onCancel={editor.onClose}
          />
        )}

        {mine.map((n, i) => (
          <SavedAnnotationDisplay key={i} text={n.text} createdAt={n.createdAt} />
        ))}
      </div>
    </div>
  );
}
