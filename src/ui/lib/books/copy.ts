/** Exact user-facing strings from the spec. Never brand any of these as a third-party catalog. */

export const COPY = {
  loadingBooks: "Loading books…",
  emptyShelf: "No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.",
  allHidden: "All your books are hidden. Turn on Show hidden to see them.",
  loadFailed: "Couldn't load your books.",
  noHidden: "No hidden books.",
  importing: "Importing…",
  tooLarge: "That file is larger than 5 MiB. Choose a smaller plain-text book.",
  notUtf8: "That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.",
  noWords: "That file has no readable words after the license text was removed.",
  uploadFailed: "Couldn't upload the file. Check your connection and try again.",
  addFailed: "Couldn't add the book. Try importing the same file again.",
  fileNotFound: "The uploaded file was not found. Choose the file again.",
  writeConflict: "Could not update the book shelf. Please try again.",
  sessionExpired: "Your session expired before the book was added. Choose the file again.",
  hideFailed: "Could not hide book. Try again.",
  restoreFailed: "Could not restore book. Try again.",
  notStarted: "Not started",
  finished: "Finished",
  loadingBook: "Loading book…",
  bookNotFound: "Book not found.",
  bookLoadFailed: "Couldn't load this book.",
  positionLoadFailed: "Couldn't load your saved place.",
  saving: "Saving your place…",
  saveFailed: "Couldn't save your place. It's kept on this device.",
  noLongerOnShelf: "This book is no longer on the shelf.",
  openedFromDevice: "Opened from this device — syncing your place.",
  finishNoteFirst: "Save or cancel your note to keep reading.",
} as const;

export function endOfBook(title: string): string {
  return `End of book. You finished ${title}.`;
}

/** FR 19 — the four non-blocking notices shown after a duplicate import. */
export function duplicateNotice(restored: boolean, hasSavedPosition: boolean): string {
  const lead = restored ? "Restored to your shelf." : "Already on the shelf.";
  return `${lead} ${hasSavedPosition ? "Opened where you left off." : "Opened at the beginning."}`;
}

/** 5 MiB, FR 7. A file of exactly this many bytes is accepted. */
export const MAX_BOOK_BYTES = 5_242_880;
