/**
 * Client-side shapes for the Books feature (spec: book-rsvp-reader). Declared
 * here, not in src/types, because the API side owns the shared schemas; these
 * mirror the spec's Data Model section.
 */

export interface BookChapter {
  index: number;
  title: string;
  firstWord: number;
  firstParagraph: number;
}

export interface BookParagraph {
  index: number;
  text: string;
  firstWord: number;
  wordCount: number;
  sceneBreakBefore?: true;
}

export interface Book {
  bookId: string;
  title: string;
  author: string;
  importedAt: string;
  scope: "shared";
  totalWords: number;
  chapters: BookChapter[];
  paragraphs: BookParagraph[];
}

export interface BookIndexEntry {
  bookId: string;
  title: string;
  author: string;
  importedAt: string;
  totalWords: number;
  /** A missing value is read as false. */
  hidden?: boolean;
}

export interface BookIndex {
  books: BookIndexEntry[];
}

export interface ReadingPosition {
  bookId: string;
  wordIndex: number;
  chapter: number;
  wpm: number;
  finished: boolean;
  updatedAt: string;
}

export interface UploadUrlResult {
  uploadUrl: string;
  key: string;
}

export type ImportResult =
  | {
      status: "IMPORTED";
      bookId: string;
      title: string;
      author: string;
      totalWords: number;
      chapterCount: number;
    }
  | {
      status: "DUPLICATE";
      bookId: string;
      title: string;
      author: string;
      restored: boolean;
      hasSavedPosition: boolean;
    };
