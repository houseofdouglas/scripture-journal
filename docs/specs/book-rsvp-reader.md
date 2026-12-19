# Spec: Book Import & RSVP Reader

**Status**: APPROVED
**Created**: 2026-12-18
**Last Updated**: 2026-12-18
**Related Specs**: [article-import](article-import.md), [annotation](annotation.md), [archive-articles](archive-articles.md), [browse-articles](browse-articles.md), [pdf-textract-extraction](pdf-textract-extraction.md), [note-history](note-history.md), [dashboard](dashboard.md), [auth](auth.md)

**Prerequisite (satisfied)**: [ADR 2026-12-18 books-content-type](../adr/2026-12-18-books-content-type.md) records the storage layout (`content/books/`, `users/<userId>/reading/`, `tmp/books/`), the `"book"` content type, and the exception that reading position is read and written through the authenticated API rather than the content cache. The constitution is not edited in feature work.

---

## Overview

**Summary**: The Reader imports a Plain Text UTF-8 book (typically from Project Gutenberg) from a Books area in the nav, finds it on a shelf, and reads it one or more words at a time with rapid serial visual presentation (RSVP); pausing shows the current paragraph, where the Reader can add a journal note, and the reading position follows the Reader across devices.

**User Roles**: Reader (any signed-in user)

**Why**: The app preserves scripture and articles for study and annotation, but a Reader who wants to read a longer book alongside their journal has no place to put it. Books are a third content type, not a kind of article: they are far longer, they are read in sequence rather than browsed, and they need a saved position. A single-fixed-spot word display lets the Reader move through a book quickly, and pausing drops them back onto ordinary paragraph text where the existing note flow applies.

**Constraints carried in from product decisions**:
- Personal, non-commercial study use. The Reader downloads the file themselves and imports it; the app never contacts gutenberg.org or any catalog.
- Imported books are shared with every signed-in user (see [ADR 2026-10-01 shared scope](../adr/2026-10-01-shared-scope-for-imports.md)). Reading position is per user.
- No app-authored screen, label, or copy brands the feature as "Project Gutenberg"; the book's title and author are the only credit shown.

---

## User Stories

- As a **Reader**, I want to add a book by choosing a `.txt` file, so that I can read it in the app without any online lookup.
- As a **Reader**, I want the license header and footer left out of what is shown and read, so that I start on the first real word of the book.
- As a **Reader**, I want to see each book's title, author, and how far through it I am, so that I can pick up the right book.
- As a **Reader**, I want to flash 1–4 words at a time at 100–1000 words per minute with a fixed focus letter, so that I can read at my own pace without moving my eyes.
- As a **Reader**, I want to pause and see the paragraph I was in, so that I can reread it in context.
- As a **Reader**, I want to add a note on that paragraph and find it later on my dashboard, so that book reading joins the rest of my journal.
- As a **Reader**, I want to reopen a past book note and land on its paragraph, so that old reflection returns me to the text that prompted it.
- As a **Reader**, I want my place saved and restored on any device, so that I can continue wherever I am.
- As a **Reader**, I want to hide a finished book from the shelf and restore it later, so that the shelf stays focused without losing the book or my notes.

---

## Functional Requirements

### Navigation and shelf

1. The nav gains a **Books** link beside "Browse Scripture" and "Browse Articles", in both the desktop and mobile menus, routing to `/books`. It is shown only to signed-in users, like the other nav links.

2. `/books` is the shelf. It lists every non-hidden book in the shared book index, newest import first. Each row shows the title (a link to `/books/<bookId>`), the author, and the **progress label** for the signed-in user:
   - `Not started` when the user has no saved position for the book.
   - `Finished` when the saved position's `finished` flag is true (the flash at the saved position included the book's last word).
   - Otherwise `{n}% read`, where `n = max(1, floor(100 × wordIndex / totalWords))`. Any in-between progress therefore shows at least 1%, and an unfinished book never shows 100%.

   A one-word book is `Not started` until that word has been shown (a position has been saved), and `Finished` from then on.

3. The shelf has an **Add a book** button that opens a file picker limited to `.txt` files. Choosing a file starts the import (FR 7–14). While the import is in flight the button is disabled and the shelf shows `Importing…`.

4. Shelf states, with exact copy:

   | State | Copy |
   |-------|------|
   | Loading the book index or the user's positions | `Loading books…` |
   | The index has no books at all (missing or empty) | `No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.` followed by the **Add a book** button |
   | The index has books, every one hidden, and **Show hidden** is off | `All your books are hidden. Turn on Show hidden to see them.` (the **Add a book** button remains available) |
   | Index or positions failed to load | `Couldn't load your books.` with a **Retry** button |
   | **Show hidden** is on and no book is hidden | `No hidden books.` |

   The empty-state button and the toolbar button are the same control (one file picker, not two flows).

5. The shelf has a **Show hidden** toggle (default off). Off shows only non-hidden books; on shows only hidden books; the two are never mixed. Each row in the default view has a **Hide from shelf** action; each row in the hidden view has a **Restore to shelf** action. Neither action asks for confirmation. Hiding or restoring never changes the book file, any journal entry, any note, or any reading position. A hidden book remains openable at `/books/<bookId>` and note links to it keep working.

6. Hide and restore set a `hidden` flag on the book's entry in the shared index (the same mechanism as `archive-articles`; the immutable book file is never modified). The row leaves the current view only after the server confirms and the shelf data is refetched. After a hide or restore succeeds, the next shelf load shows the new state. Because the index is shared, a hide is visible to every user, as with archived articles. The book file `content/books/<bookId>.json` is never deleted by any feature in this spec.

### Import: the two-step upload

7. **Step 1 — upload.** In the browser, before anything is sent, the chosen file's size is checked: a file larger than 5 MiB (5,242,880 bytes) is rejected with `That file is larger than 5 MiB. Choose a smaller plain-text book.` and nothing is uploaded. Otherwise the browser asks the API for an upload URL (`POST /books/import/upload-url`) and sends the file bytes straight to temporary storage with it. The upload URL expires after 5 minutes, accepts only content type `text/plain`, and names a temporary key of the form `tmp/books/<uuid>.txt`. The file never passes through the API.

8. **Step 2 — import.** The browser then asks the API to parse and store the book (`POST /books/import` with the temporary key and the file name). The API accepts only keys of the form `tmp/books/<uuid>.txt` (no client-chosen paths) and confirms the object exists. It then validates in this order: size, UTF-8 text, then boilerplate removal and the no-words check. The temporary object is deleted afterwards on every outcome (best effort). Abandoned temporary uploads expire within one day.

9. The API rejects an uploaded object larger than 5,242,880 bytes (the browser check can be bypassed) with the same message as the browser, `That file is larger than 5 MiB. Choose a smaller plain-text book.` A file of exactly 5,242,880 bytes is accepted.

10. A file that is not valid UTF-8 text is rejected with `That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.` "Not valid UTF-8 text" covers byte sequences that are not valid UTF-8, files containing NUL bytes, and UTF-16 files. A leading UTF-8 byte-order mark is accepted and ignored.

11. A file that has no words left after the boilerplate is removed (including an empty file and a file that is only a license header and footer) is rejected with `That file has no readable words after the license text was removed.` A "word" is defined in FR 22.

12. A copyright notice anywhere in the header never blocks an import. A rejected import writes nothing: no book file, no index entry, no position.

13. **Failures during import**, shown inline on the shelf in an error strip, with exact copy:

    | Failure | Copy |
    |---------|------|
    | The upload-URL request or the file upload fails (network failure, non-success reply) | `Couldn't upload the file. Check your connection and try again.` |
    | The import step fails to return a reply (network failure) | `Couldn't upload the file. Check your connection and try again.` |
    | The import step reports a server failure (a 5xx reply, including the index-update failure in the Error table) | `Couldn't add the book. Try importing the same file again.` |
    | The temporary file is missing at the import step | `The uploaded file was not found. Choose the file again.` |
    | The import step reports a write conflict | `Could not update the book shelf. Please try again.` |
    | The session has expired at either step (401) | The import is abandoned and the Reader is sent to the existing login with a return to `/books`. After signing in, the shelf shows the notice `Your session expired before the book was added. Choose the file again.` |

    The strip has no navigation and the shelf remains usable. The size, UTF-8, and no-words rejections show their messages from FR 7, 9, 10, 11.

### Import: header, footer, title, author

14. A file has a **Gutenberg-style header** when it contains a line whose trimmed text begins `*** START OF` and ends `***` (any title text between). If it also contains a later line whose trimmed text begins `*** END OF`, that line is the footer start. The book body is the text strictly between the start-marker line and the footer line; if there is no footer line, the body runs to the end of the file. Everything before the start marker (including any license text) and everything from the footer line on is not part of the book, is not shown, and is not read as words.

15. When a Gutenberg-style header is present, the title is taken from a `Title:` line and the author from an `Author:` line appearing before the start marker (an indented line directly after either is a continuation of that value, joined with a single space). If one of the two lines is missing, only that field falls back (FR 16).

16. When there is no Gutenberg-style header, the whole file is the body. Title falls back to the file name with its final extension removed (trimmed; `Untitled` if nothing remains). Author falls back to `Unknown`.

17. Title and author are trimmed, internal whitespace runs collapse to one space, and each is cut to 200 characters. They render as plain text everywhere (never as markup).

### Import: cleaned text, identity, and duplicates

18. The **cleaned book text** is the body with a leading BOM removed, every line break normalized to `\n` (CR+LF, a lone CR, and a lone LF each count as one line break), trailing whitespace removed from each line, and leading and trailing blank lines removed. The `bookId` is the SHA-256 of the cleaned book text, as 64 lowercase hex characters. Title and author are not part of the hash.

19. If `content/books/<bookId>.json` already exists, the import returns `DUPLICATE` and writes no new book file. The shelf does not gain a second row, and every Reader's saved position is untouched. If that book is currently hidden, the import restores it to the shelf (the Reader's act of importing it again is treated as asking for it back). If the book file exists but its index entry is missing, the import adds the entry. The client opens the book and, once the reader has opened, shows one of four non-blocking notices:

    | Book was hidden | This user has a saved position | Notice |
    |---|---|---|
    | No | Yes | `Already on the shelf. Opened where you left off.` |
    | No | No | `Already on the shelf. Opened at the beginning.` |
    | Yes | Yes | `Restored to your shelf. Opened where you left off.` |
    | Yes | No | `Restored to your shelf. Opened at the beginning.` |

20. Different cleaned text is always a new book, even with the same title and author. Two books with the same title both appear on the shelf.

21. A successful new import writes the book file (never overwriting an existing one) and adds a shelf index entry. The next shelf load shows the new book. The client then navigates to `/books/<bookId>`.

### Import: words, paragraphs, chapters

22. A **word** is a whitespace-separated token that contains at least one letter or digit after emphasis underscores are removed (FR 25). Tokens with no letter or digit (for example a lone `--`) stay in the paragraph text but are not flashed and are not counted. `totalWords` is the count of words in the book. The first word of the book body has word index 0.

23. **Paragraphs**: a blank line separates paragraphs. A chapter heading line (FR 24), an illustration marker (FR 26), and a scene break line (FR 27) each also end the paragraph before them and start a new one after them, whether or not a blank line surrounds them. Within a block of consecutive text lines, a line break is dropped (the two lines become one run of text separated by a single space) when neither the line nor the next line begins with whitespace and the line is at least 50 characters long. Otherwise the line break is kept. Net effect: wrapped prose is one paragraph; verse and indented letter or address lines stay on separate lines. Paragraph `index` counts spoken paragraphs from 0 across the whole book; this is the `blockId` for notes. A paragraph with no words is dropped.

24. **Chapters**: a chapter heading is a line that, with surrounding whitespace ignored, starts with the word `CHAPTER` (any case) followed by whitespace and a number — Arabic digits or a Roman numeral — and then either the end of the line or a period, colon, or dash followed by optional title text. It is recognized on its own line even with no blank line before or after it. The chapter's title is the heading line, trimmed. Heading lines are not paragraphs and are not read as words; the chapter's first word is the first word after the heading. A heading with no words before the next heading (such as a table-of-contents line) creates no chapter. Text before the first chapter heading forms a chapter titled `Opening`. A book with no chapter headings is one chapter titled with the book title. Number words (`CHAPTER ONE`), `BOOK`, `PART`, and other heading words do not start a chapter.

25. **Emphasis underscores**: underscores at the start or end of a word, including next to punctuation (`_very_`, `(_very_),`), are removed from the flashed word and from the paragraph text shown on pause. Underscores inside a word are kept.

26. **Illustration markers**: a line that, trimmed, begins `[Illustration` (any case) and closes with `]` on the same line or on a later line of the same block of consecutive text lines is an illustration marker. It is removed entirely: it is not shown, not read, not a paragraph, and does not join the lines on either side of it into one paragraph. A `[Illustration` with no closing `]` before the end of its block is ordinary text, read and shown like any other.

27. **Scene breaks**: a line whose only non-space characters are three or more asterisks separated by spaces (for example `*       *       *`) is not a paragraph and is not read. It marks that the next paragraph is preceded by a scene break, which pauses playback (FR 38). A scene break at the very start or end of the book has no effect.

### Reader page

28. `/books/<bookId>` is the reader. It loads the whole book with one request for `content/books/<bookId>.json` and the Reader's saved position with one authenticated request. The reader shows its first word only after the book has loaded and the position request has finished with a result: a saved position, or a confirmed absence of one (a successful reply that says there is none).

29. Reader states, with exact copy:

    | State | Copy |
    |-------|------|
    | Loading | `Loading book…` |
    | Book file missing (unknown `bookId`) | `Book not found.` with a **Back to Books** link to `/books` |
    | Book request failed | `Couldn't load this book.` with a **Retry** button and a **Back to Books** link |
    | Saved-position request failed (network or server error) | `Couldn't load your saved place.` with a **Retry** button and a **Back to Books** link. The reader does not open at word 0, shows no flash area or controls, and saves nothing until a retry succeeds |
    | Saved position confirmed absent | The reader opens paused at word 0; saving is allowed once the Reader acts (FR 48) |
    | Playback stops on the last word | `End of book. You finished {title}.` |

30. With no saved position the reader opens paused at word 0 with 300 words per minute. Playback never starts on its own: opening a book always leaves it paused until the Reader presses Play. Opening a book does not by itself save anything.

31. The header of the reader shows the book title, the author, the current chapter title, and the progress label computed from the reader's current word (FR 2). Before the Reader's first action on a book with no saved position, the label is `Not started`.

32. The flash area shows the current word(s) in one fixed place, in a serif face. The text is not centered: it is positioned by its focus letter (FR 33).

33. **Focus letter**: one character in the flashed text is highlighted (bold weight as well as a color change, so it does not rely on color alone). The highlighted character is at 0-based index `max(0, floor(n / 2) − 1)`, where `n` is the number of characters of the displayed text (for several words, the words joined by one space, including attached punctuation). The focus letter sits on one fixed horizontal axis: the highlighted character is at the same screen x-position for every flash at a given viewport width, with the rest of the text extending to its left and right. Text too wide for the available width is reduced in size until it fits; the page never scrolls horizontally because of the flash area.

34. **Words at a time**: 1–4 consecutive words are flashed together on one line. Default 1. Changing the value takes effect on the next flash and does not move the position. The setting is remembered on this device in the browser and is not part of the saved reading position.

35. **Speed**: 100–1000 words per minute, integers, default 300. **Slower** and **Faster** change it by exactly 50 and stop at the limits (Slower is disabled at 100; Faster at 1000). The current value is shown as `{n} wpm`. A saved value that is not a multiple of 50 is shown and used as-is. Changing speed while playing applies from the next flash.

36. **Hold time**: the base hold for a flash is `60000 / wpm × (words in the flash)` milliseconds. The hold is exactly twice the base hold when the last word of the flash ends with `.`, `!`, `?`, `;`, or `:`, ignoring any closing quotation marks or brackets after that character. Punctuation on earlier words in the same flash does not extend the hold.

37. **Play / Pause**: pressing **Play** starts advancing; the control then reads **Pause**. Pressing **Pause** stops on the current word. If the current flash includes the book's last word (a finished book, or after `End of book. You finished {title}.`), pressing **Play** starts again at the first word of the book. Play is disabled while a note editor is open, with the helper text `Save or cancel your note to keep reading.` Playback also pauses automatically when the page becomes hidden (tab switched, screen locked). Playback advances by the number of words in the flash; when a flash includes the last word, playback stops there and shows the `End of book.` message.

38. **Scene break pause**: when the next flash begins a paragraph that is preceded by a scene break, playback shows a blank flash area for exactly 1,000 ms (independent of speed) before that flash. Stepping and jumping do not pause for scene breaks.

39. **Back one sentence**: moves the current word to the first word of the current sentence; if the current word already is the first word of a sentence (or of the book), to the first word of the previous sentence. A sentence starts after a word ending in `.`, `!`, or `?` (ignoring closing quotation marks and brackets), or at word 0. Abbreviations such as `Mr.` count as sentence ends. Play state is unchanged.

40. **Step**: while paused, **Previous word** and **Next word** move the current word by exactly 1 regardless of words-at-a-time. They are disabled at word 0 and at the last word respectively, and are disabled while playing.

41. **Chapter jump**: a **Chapters** control lists every chapter by title and marks the current one. Choosing a chapter moves the current word to that chapter's first word. Play state is unchanged. A single-chapter book still shows the control with its one entry.

42. **Keyboard**: Space toggles Play/Pause, and while paused the Left and Right arrow keys trigger Previous word and Next word, only when focus is not in a text field, on a button, or on a link.

### Pause view and notes

43. While paused, the reader shows the paragraph that contains the current word, with the current word visibly distinguished (marked as the current word for assistive technology as well as styled), below the flash area. While playing, no paragraph text is shown.

44. The paused paragraph carries the same add-note control used on a verse or article paragraph, visible without hover. It opens the same inline editor ("Save Note" / "Cancel") and posts to the existing `POST /entries/annotate`, with `contentType: "book"`, `contentRef: "content/books/<bookId>.json"`, `contentTitle` = the book title, `blockId` = the paragraph index, and the `projectId` of the active project. The server derives the user from the session as for every other annotation. All error, retry, and expired-session behavior of the annotation spec applies unchanged.

45. Notes saved today on the paused paragraph appear inline below it, as for articles. Moving to a different paragraph (by step, jump, or back-one-sentence) while the editor is closed shows that paragraph and its notes for today.

46. A saved book note is a normal journal entry. It appears on the dashboard and in past-entry views like article notes, with the book title as the content title and the block label `¶ {blockId + 1}`. In the past-entry view for a book entry, each note's block label and the entry's content link point to `/books/<bookId>?paragraph=<blockId>` (the entry's link uses its first annotation's `blockId`). The dashboard's "Study Today →" for a book entry goes to `/books/<bookId>`. See Amends.

### Reading position

47. The saved position is `{ wordIndex, chapter, wpm, finished, updatedAt }`, one per user per book, stored apart from the book file and independent of the active project. `wordIndex` is the first word of the flash on screen. The server derives `chapter` (the 0-based index of the chapter containing `wordIndex`) and `finished` (true when the flash of `wordsInFlash` words starting at `wordIndex` includes the book's last word) from what the client sends; the client sends neither.

48. **When saves happen.** Opening a book saves nothing. Once saving is allowed, the position is saved: immediately when the Reader presses Play; at least once every 10 seconds of continuous playback; immediately on pause, step, chapter jump, back-one-sentence, speed change, and when the page becomes hidden. Saves are never issued more often than once per second except for the immediate cases. Saving is allowed from the Reader's first action in a visit, except in a visit opened from a `?paragraph=` link (FR 52), where it is allowed only from the moment the Reader presses Play. Saving is never allowed while the saved-position request has failed (FR 29).

49. While a save is in flight the reader shows `Saving your place…` beside the progress label. This never blocks playback or any control.

50. If a save fails (network or server error, or a 422), the position is kept on this device (keyed by signed-in user and book), the reader shows `Couldn't save your place. It's kept on this device.`, and the save is retried on the next position change and at least every 30 seconds. When a retry succeeds, the message clears and the local copy is marked synced. A save that is rejected because the book no longer exists (404) shows `This book is no longer on the shelf.`, discards the local copy, saves nothing, and returns the Reader to `/books`, where that message is shown as a notice.

51. **Local copy and the saved position.** The local copy records the position the Reader reached, the speed, whether it is synced, and the `updatedAt` of the saved position it was built on (or none, if none existed). On open, once the saved-position request has a result: if an unsynced local copy exists and the saved position is still the one it was built on (same `updatedAt`, or no saved position then and now), the reader opens at the local copy, shows `Opened from this device — syncing your place.`, and retries the save. If the saved position has changed since (another device saved after), the reader opens at the saved position, the local copy is discarded, and no message about it is shown: an older local copy never overwrites a newer saved position. Two devices racing are otherwise resolved last write wins by server write time. A position saved on one device is what the next load of that book on another device shows.

52. **Opening from a past entry.** `/books/<bookId>?paragraph=<index>` opens the reader paused at the first word of that paragraph, showing that paragraph, at the saved speed. It does not change the saved position until the Reader presses Play. Until then, stepping, back-one-sentence, and chapter jump move the view without saving. A `paragraph` value that is not an integer within the book is ignored and the reader opens at the saved position as usual (with saving allowed from the first action).

---

## Error States & Edge Cases

| Scenario | What Happens |
|----------|-------------|
| File over 5 MiB chosen in the browser | Strip: `That file is larger than 5 MiB. Choose a smaller plain-text book.`; nothing is uploaded |
| Uploaded object over 5,242,880 bytes reaches the import step | `422 FILE_TOO_LARGE` with that same message; temporary object deleted |
| File of exactly 5,242,880 bytes with valid text | Accepted |
| Invalid UTF-8, NUL bytes, or UTF-16 file | Strip: `That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.` (`422 NOT_UTF8_TEXT`) |
| Empty file, whitespace-only file, or header + footer with nothing between | Strip: `That file has no readable words after the license text was removed.` (`422 NO_WORDS`) |
| Upload to temporary storage fails, or the upload URL cannot be obtained | Strip: `Couldn't upload the file. Check your connection and try again.` |
| Import step called with a key that is not `tmp/books/<uuid>.txt` | `422 VALIDATION_ERROR` |
| Import step called for a temporary object that does not exist (expired or never uploaded) | `422 VALIDATION_ERROR` with `The uploaded file was not found. Choose the file again.` |
| Session expires during import (either step) | Login redirect with return to `/books`; after sign-in the shelf shows `Your session expired before the book was added. Choose the file again.` |
| Book file written but the index update failed | `500 IMPORT_FAILED`; strip: `Couldn't add the book. Try importing the same file again.`; importing the same file again repairs the index (FR 19) |
| Index write conflict on all 3 retries during import | `409 WRITE_CONFLICT`; strip: `Could not update the book shelf. Please try again.` |
| Header start marker present but no footer marker | Body runs to end of file |
| Footer marker present but no start marker | Treated as no header: whole file is the body; title and author fall back (FR 16) |
| Header present with no `Title:` or no `Author:` line | That field alone falls back: file name without extension / `Unknown` |
| File name has no extension, or only an extension (`.txt`) | Title is the whole name, or `Untitled` |
| Copyright notice in the header | Import proceeds |
| Front matter after the start marker (title page, "Produced by …", contents) | Part of the body, read as words; not stripped |
| Text uses CR+LF, lone CR, or LF line breaks | All three are line breaks; the same cleaned text and `bookId` result |
| Identical cleaned text imported again, same or different user | `DUPLICATE`; no new file; no new shelf row; positions untouched; notice per FR 19 |
| Same text with a different license header or file name | Same `bookId` (hash is of the cleaned body); first import's title and author stay |
| Same title and author, different text | New book, second shelf row |
| Table-of-contents lines `CHAPTER I.` … `CHAPTER XII.` before the real chapters | No chapters created from heading lines that have no words before the next heading |
| `CHAPTER` heading directly between two text lines with no blank lines | Recognized as a heading; the text lines become two paragraphs |
| Indented ` CHAPTER IV.` on its own line | Recognized (surrounding whitespace is ignored) |
| `CHAPTER ONE`, `BOOK II`, `PART THREE` | Ordinary text; no chapter |
| Words before the first chapter heading | Chapter titled `Opening` |
| `[Illustration` with no closing `]` in its block | Ordinary text, read and shown |
| Illustration marker spanning several lines | Removed as one unit; neighbors are not joined |
| Verse or letter lines (indented or shorter than 50 characters) | Line breaks kept in the paused paragraph; words still read in order |
| Single very long word (wider than the screen) | Flash text is reduced in size to fit; no horizontal page scroll |
| Scene break at start or end of the book | No pause, no empty paragraph |
| Playback reaches the last word | Stops; shows `End of book. You finished {title}.`; position saved with `finished: true` |
| **Play** pressed when the current flash includes the last word | Starts again at the first word |
| Browser tab hidden while playing | Playback pauses; position saved |
| Saved-position request fails when opening | `Couldn't load your saved place.` with **Retry**; no flash area, no controls, no saves |
| Saved-position request succeeds and says there is none | Opens at word 0; saving allowed from the Reader's first action |
| Position save fails (network, 5xx) or returns 422 | `Couldn't save your place. It's kept on this device.`; local copy kept; retried |
| Position save returns 404 (no such book) | `This book is no longer on the shelf.`; nothing saved; return to `/books` |
| Position save returns 401 (expired session) | Local copy kept as unsynced; the existing login redirect with return path applies; the place syncs after sign-in |
| Local unsynced copy exists, saved position changed on another device since | Reader opens at the saved position; local copy discarded |
| Local unsynced copy exists, saved position unchanged | Reader opens at the local copy with `Opened from this device — syncing your place.` |
| Same book open on two devices | Last write wins; each device shows its own position until reopened |
| `?paragraph=` that is not an integer or is out of range | Ignored; opens at the saved position |
| Opened from `?paragraph=`, Reader steps without pressing Play | View moves; nothing saved |
| Unknown `bookId` | `Book not found.` with **Back to Books** |
| Hide/restore request for an id not in the index | `404 NOT_FOUND`; inline `Could not hide book. Try again.` / `Could not restore book. Try again.` |
| Hide/restore on a book already in that state | Idempotent `200 OK`, no change |
| Hide/restore index write conflict on all 3 retries | `409 WRITE_CONFLICT`; the row's state is unchanged |
| Every book is hidden and **Show hidden** is off | `All your books are hidden. Turn on Show hidden to see them.` |
| Signed-out visitor opens `/books` or `/books/<bookId>` | Existing login behavior (redirect to `/login` with a return path; no "session expired" message for visitors who were never signed in) |
| Write or per-user read called without a valid token | `401 UNAUTHORIZED` |
| Book note saved, then the book is hidden | Note and past-entry link continue to work |
| Two users import the same file at the same time | Both receive the same `bookId`; one write wins, the other returns `DUPLICATE` |

---

## Data Model

### `Book` — `content/books/<bookId>.json` (immutable, shared)

| Field | Type | Required | Validation | Notes |
|-------|------|----------|------------|-------|
| `bookId` | `string` | Yes | 64 lowercase hex | SHA-256 of the cleaned book text (FR 18) |
| `title` | `string` | Yes | 1–200 chars, trimmed | FR 15–17 |
| `author` | `string` | Yes | 1–200 chars, trimmed | FR 15–17 |
| `importedAt` | `string` | Yes | ISO 8601 datetime | Server time of first import |
| `scope` | `"shared"` | Yes | literal | ADR 2026-10-01 |
| `totalWords` | `number` | Yes | integer ≥ 1 | Equals the sum of every paragraph's `wordCount` |
| `chapters` | `Chapter[]` | Yes | ≥ 1 item | Ordered; `chapters[0].firstWord` is 0 |
| `paragraphs` | `Paragraph[]` | Yes | ≥ 1 item | Ordered; `paragraphs[i].index === i` |

**`Chapter`**: `{ index: number; title: string; firstWord: number; firstParagraph: number }` — `index` 0-based and equal to array position; `title` 1–200 chars; `firstWord` strictly increasing; `firstParagraph` is the index of the paragraph containing `firstWord`.

**`Paragraph`**: `{ index: number; text: string; firstWord: number; wordCount: number; sceneBreakBefore?: true }` — `index` is the note `blockId`; `text` is plain text with kept line breaks as `\n` and no emphasis underscores at word edges; `wordCount` ≥ 1; `firstWord` equals the previous paragraph's `firstWord + wordCount`; the first paragraph has `firstWord` 0.

No stored HTML. The book file holds no per-word array: words are the paragraph's whitespace-separated tokens that contain a letter or digit.

### `BookIndex` — `content/books/index.json` (shared, mutable)

| Field | Type | Required | Validation | Notes |
|-------|------|----------|------------|-------|
| `books[].bookId` | `string` | Yes | 64 lowercase hex | |
| `books[].title` | `string` | Yes | 1–200 chars | Copied from the book |
| `books[].author` | `string` | Yes | 1–200 chars | Copied from the book |
| `books[].importedAt` | `string` | Yes | ISO 8601 | |
| `books[].totalWords` | `number` | Yes | integer ≥ 1 | Lets the shelf compute progress without opening books |
| `books[].hidden` | `boolean` | Yes | | Default `false`; a missing value is read as `false` |

Entries are unique by `bookId`. Written with the existing conditional-write-with-retry pattern (up to 3 attempts).

### `ReadingPosition` — `users/<userId>/reading/<bookId>.json` (per user)

| Field | Type | Required | Validation | Notes |
|-------|------|----------|------------|-------|
| `bookId` | `string` | Yes | 64 lowercase hex | Matches the file name |
| `wordIndex` | `number` | Yes | integer, 0 ≤ n < the book's `totalWords` | First word of the flash on screen |
| `chapter` | `number` | Yes | integer, 0 ≤ n < the book's chapter count | Server-derived from `wordIndex` |
| `wpm` | `number` | Yes | integer, 100–1000 | |
| `finished` | `boolean` | Yes | | Server-derived: the flash included the last word |
| `updatedAt` | `string` | Yes | ISO 8601, server-assigned | |

Not stored in the book file. Not scoped by project. Written only by that user's session. Read and written only through the authenticated API, never through the content cache (ADR 2026-12-18).

### `JournalEntry` / `UserIndex` — changes to existing types

See Amends. In short: `contentType` gains `"book"`; for a book entry `contentRef` is `content/books/<bookId>.json`, `contentTitle` is the book title, and each annotation's `blockId` is the paragraph `index` (0-based across the whole book). Existing entries and indexes remain valid with no backfill.

### Local device copy (browser)

Per signed-in user and book: the last `{ wordIndex, wpm }`, the `updatedAt` of the saved position it was built on (or none), and a `synced` flag. The words-at-a-time setting is stored per device and is not synced.

---

## API Contract

All routes below require `Authorization: Bearer <token>`; a missing or invalid token returns `401 { error: "UNAUTHORIZED", message: "Authentication required" }`. All input validation failures, on every route, return `422 { error: "VALIDATION_ERROR", message: string, fields?: Record<string, string> }` unless a more specific code is listed. Note text and file contents are never logged.

### `POST /books/import/upload-url`

**Description**: Returns a presigned upload URL for sending a book file straight to temporary storage.

**Request**: no body.

**Response — 200 OK**:
```typescript
{ data: { uploadUrl: string; key: string } } // uploadUrl expires in 5 minutes, accepts content type text/plain only; key matches tmp/books/<uuid>.txt
```

### `POST /books/import`

**Description**: Parses, cleans, validates, content-addresses, and stores the book from a previously uploaded temporary file. Deletes the temporary object on every outcome (best effort).

**Request**:
```typescript
{
  key: string;       // must match tmp/books/<uuid>.txt
  fileName: string;  // 1–255 chars; used only for the title fallback
}
```

**Response — 200 OK, new book**:
```typescript
{ data: { status: "IMPORTED"; bookId: string; title: string; author: string; totalWords: number; chapterCount: number } }
```

**Response — 200 OK, same cleaned text already present**:
```typescript
{ data: {
  status: "DUPLICATE"; bookId: string; title: string; author: string;
  restored: boolean;          // true if it had been hidden and is now restored
  hasSavedPosition: boolean;  // whether the signed-in user already has a saved position
} }
```

**Response — 422 (too large)**: `{ error: "FILE_TOO_LARGE"; message: "That file is larger than 5 MiB. Choose a smaller plain-text book." }`

**Response — 422 (not text)**: `{ error: "NOT_UTF8_TEXT"; message: "That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again." }`

**Response — 422 (no words)**: `{ error: "NO_WORDS"; message: "That file has no readable words after the license text was removed." }`

**Response — 422 (bad request)**: `{ error: "VALIDATION_ERROR"; message: string; fields?: Record<string, string> }` — malformed `key` or `fileName`, or the temporary object does not exist (`message: "The uploaded file was not found. Choose the file again."`).

**Response — 409**: `{ error: "WRITE_CONFLICT"; message: "Could not update the book shelf. Please try again." }`

**Response — 500**: `{ error: "IMPORT_FAILED"; message: "Couldn't add the book. Try importing the same file again." }` — returned when the book file was written but the index update failed (logged as a data inconsistency), and for any other unexpected failure in this step.

### `GET /books/reading`

**Description**: The signed-in user's saved positions for all books (feeds shelf progress).

**Response — 200 OK**:
```typescript
{ data: { positions: Array<{ bookId: string; wordIndex: number; chapter: number; wpm: number; finished: boolean; updatedAt: string }> } } // empty array when none
```

### `GET /books/:bookId/position`

**Request**: path `{ bookId: string }` — 64 lowercase hex.

**Response — 200 OK**: `{ data: { bookId; wordIndex; chapter; wpm; finished; updatedAt } | null }` — `null` is a confirmed absence: the user has no position for that book.

**Response — 422**: `bookId` is not 64 lowercase hex.

### `PUT /books/:bookId/position`

**Description**: Saves (replaces) the user's position for that book. Last write wins. The server derives `chapter` and `finished`.

**Request**:
```typescript
// Path: { bookId: string }
// Body
{ wordIndex: number; wpm: number; wordsInFlash: number } // integers; wpm 100–1000; wordsInFlash 1–4
```

**Response — 200 OK**: `{ data: { bookId; wordIndex; chapter; wpm; finished; updatedAt } }`

**Response — 404**: `{ error: "NOT_FOUND"; message: "Book not found" }` when no book file exists for `bookId`.

**Response — 422**: `{ error: "VALIDATION_ERROR"; message: string; fields: Record<string, string> }` when `wordIndex` is not an integer in `0 … totalWords − 1`, or `wpm` or `wordsInFlash` is out of range, naming the offending field.

### `POST /books/:bookId/hide` and `POST /books/:bookId/restore`

**Description**: Sets `hidden` to `true` / `false` on the shared index entry. Idempotent.

**Response — 200 OK**: `{ data: { bookId: string; hidden: true } }` (hide) or `{ data: { bookId: string; hidden: false } }` (restore).

**Response — 404**: `{ error: "NOT_FOUND"; message: "Book not found in index" }`

**Response — 409**: `{ error: "WRITE_CONFLICT"; message: "Could not update the book shelf. Please try again." }`

### `POST /entries/annotate` — existing endpoint, extended

`contentType` additionally accepts `"book"`. For `"book"`, `contentRef` must be `content/books/<bookId>.json`; otherwise `422 VALIDATION_ERROR`. Everything else (request, `200`, `409`, `422`, auth) is as in the annotation spec.

### Direct reads (same path as articles; no API call)

- `GET content/books/<bookId>.json` → `Book`.
- `GET content/books/index.json` → `BookIndex`; a missing object is the shelf's empty state.

Reading positions are never read this way.

---

## Amends

This spec changes behavior defined in three other specs. Those specs are not edited here; implementation applies these exact deltas to them (and updates those spec files as part of the implementation work).

| Spec | Where | Delta |
|------|-------|-------|
| `annotation.md` | Data Model — `JournalEntry.contentType` and `UserIndex.entries[].contentType`; API Contract — `POST /entries/annotate` request `contentType` | The union becomes `"scripture" \| "article" \| "book"`. |
| `annotation.md` | FR 8 (`blockId`) and the `annotations[].blockId` comments | For `contentType: "book"`, `blockId` is the paragraph `index` (0-based) across the whole book, i.e. the book's `paragraphs[i].index`. |
| `annotation.md` | FR 6 / `contentRef` validation | For `"book"`, `contentRef` must equal `content/books/<bookId>.json` where `<bookId>` is 64 lowercase hex. The existing `content/` prefix rule stays. |
| `note-history.md` | FR 21 (block label) | Add: `¶ {blockId + 1}` for `contentType: "book"` (same label as articles). |
| `note-history.md` | FR 20 modal footer link and any link to a past entry's content | For a book entry the link is `/books/<bookId>?paragraph=<blockId>` (the entry's first annotation for the entry-level link; each note's own `blockId` for its block label). The note-history rail and jump-to-block (FR 6–18, 26–30) are not added to the book reader (see Out of Scope); a book annotation shown in the modal navigates to the reader instead of scrolling. |
| `dashboard.md` | Past Entry View content link and the "Study Today →" button | A book entry's content link and its block labels point to `/books/<bookId>?paragraph=<index>`; "Study Today →" for a book entry navigates to `/books/<bookId>`. Entry cards show the book title as the content title. |

---

## Acceptance Criteria

### Import — happy path

- [ ] Choosing a `.txt` file with a Gutenberg-style header from **Add a book** shows `Importing…`, requests an upload URL, uploads the file, calls the import step, then navigates to `/books/<bookId>`.
- [ ] The shelf row for that book shows the title from the `Title:` line and the author from the `Author:` line.
- [ ] The reader opens paused on the first word after the `*** START OF` line; no word from the license header or the footer appears in any paragraph text of the stored book.
- [ ] A file with no start marker imports in full; its title is the file name without extension and its author is `Unknown`.
- [ ] A file whose header contains `Copyright` text imports successfully.
- [ ] A file with no text before its first chapter heading and with `CHAPTER I.`, `CHAPTER II.`, and `CHAPTER 3` heading lines yields exactly three chapters, listed in the **Chapters** control by their heading text.
- [ ] A file with a sentence before the first `CHAPTER` line yields a first chapter titled `Opening` containing that sentence.
- [ ] A file with no `CHAPTER` lines yields exactly one chapter titled with the book title.
- [ ] A table-of-contents run of `CHAPTER` lines followed directly by the real chapter headings yields only the real chapters.
- [ ] `CHAPTER ONE`, `BOOK II`, and `PART THREE` lines produce no chapters and are part of paragraph text.
- [ ] A `CHAPTER IV.` heading with leading spaces, and one placed directly between two text lines with no blank lines, are each recognized as chapter headings.
- [ ] Files using CR+LF, lone CR, and LF line breaks for the same text produce the same `bookId`.
- [ ] A `[Illustration]` line and a three-line `[Illustration: …]` block appear in no paragraph text and no flash; an `[Illustration` with no closing `]` in its block appears as ordinary text.
- [ ] A `*       *       *` line is in no paragraph text and no flash; the next paragraph has `sceneBreakBefore` set and its first flash is preceded by a blank flash area of 1,000 ms.
- [ ] `_very_` is flashed as `very` and shown as `very` in the paused paragraph; `_very good_` is shown as `very good`.
- [ ] Prose wrapped across lines at 70 columns is one paragraph in the stored book; a three-line stanza with lines under 50 characters keeps its three lines; an indented letter line keeps its line break.
- [ ] Importing the identical file a second time returns `DUPLICATE`, opens the same `bookId`, leaves the shelf with one row, and leaves the saved position unchanged.
- [ ] The four duplicate notices of FR 19 each show for their combination of hidden / has-saved-position.
- [ ] Importing the same body with a different header returns the same `bookId`.
- [ ] Importing a file whose body differs by one word creates a second book with a different `bookId`.
- [ ] Re-importing the file of a hidden book returns `DUPLICATE` with `restored: true` and the book reappears in the default shelf view.
- [ ] A valid file of exactly 5,242,880 bytes imports successfully.
- [ ] The stored file `content/books/<bookId>.json` has `totalWords` equal to the sum of its paragraphs' `wordCount`, and `bookId` equals the SHA-256 of the cleaned text.
- [ ] After a successful import the temporary object at the issued key no longer exists.

### Import — errors

- [ ] A 5,242,881-byte file chosen in the browser shows `That file is larger than 5 MiB. Choose a smaller plain-text book.` and no upload-URL request or upload is made.
- [ ] The import step returns `422 FILE_TOO_LARGE` with that same message when the uploaded object is 5,242,881 bytes, and deletes the object.
- [ ] A file with an invalid UTF-8 byte sequence, a file containing a NUL byte, and a UTF-16 file each return `422 NOT_UTF8_TEXT` and show `That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again.`
- [ ] An empty file and a file containing only a header and footer each return `422 NO_WORDS` and show `That file has no readable words after the license text was removed.`
- [ ] After any rejected import no object exists under `content/books/` for it and the shelf is unchanged.
- [ ] A failed upload shows `Couldn't upload the file. Check your connection and try again.` and the shelf remains usable.
- [ ] An import step that returns `500 IMPORT_FAILED` shows `Couldn't add the book. Try importing the same file again.`; importing the same file afterwards adds the missing index entry.
- [ ] An import step with a key outside `tmp/books/<uuid>.txt`, and one with a key whose object does not exist, each return `422 VALIDATION_ERROR`; the second shows `The uploaded file was not found. Choose the file again.`
- [ ] A `401` at the upload-URL step or at the import step sends the Reader to the login with a return to `/books`; after sign-in the shelf shows `Your session expired before the book was added. Choose the file again.`

### Shelf

- [ ] With no books in the index, `/books` shows `No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.` and an **Add a book** button that opens the file picker.
- [ ] With one or more books in the index, all hidden, and **Show hidden** off, `/books` shows `All your books are hidden. Turn on Show hidden to see them.` and not the `No books yet.` text.
- [ ] While the index loads, `/books` shows `Loading books…`.
- [ ] If the index or positions request fails, `/books` shows `Couldn't load your books.` and **Retry** refetches.
- [ ] The nav shows **Books** beside "Browse Scripture" and "Browse Articles" in desktop and mobile menus, and the link goes to `/books`.
- [ ] A shelf row shows `Not started` with no saved position; `37% read` at saved `wordIndex` 370 of 1,000 unfinished; `1% read` at saved `wordIndex` 0 of 1,000 unfinished; `1% read` at saved `wordIndex` 3 of 1,000 unfinished; `99% read` at saved `wordIndex` 995 of 1,000 with `finished` false; and `Finished` when `finished` is true.
- [ ] For a one-word book: the row shows `Not started` before any position is saved, and `Finished` after the first position save for it.
- [ ] None of the app-authored copy on the shelf, the reader, the nav, the notices, or the errors contains the words "Project Gutenberg" (book body text and book titles are shown as imported and are not checked).
- [ ] **Hide from shelf** removes the row from the default view only after the server confirms and sets `hidden: true` on the index entry; **Show hidden** then lists it with a **Restore to shelf** action; restoring returns it to the default view; after each, the next shelf load shows the new state.
- [ ] With **Show hidden** on and nothing hidden, the page shows `No hidden books.`
- [ ] After hiding a book, `content/books/<bookId>.json` is unchanged, `/books/<bookId>` still opens it, and its journal entries still render.
- [ ] A failed hide shows `Could not hide book. Try again.` and the row stays; a failed restore shows `Could not restore book. Try again.`
- [ ] Hide on an already hidden book and restore on a visible book each return `200` with no change.

### Reader — display and controls

- [ ] While loading, the reader shows `Loading book…`; for a missing book file it shows `Book not found.` and a **Back to Books** link; on a failed book request it shows `Couldn't load this book.` with **Retry**.
- [ ] When the saved-position request fails, the reader shows `Couldn't load your saved place.` with **Retry**; it shows no flash area and no controls, issues no position save, and **Retry** refetches the position and then opens the reader.
- [ ] When the saved-position request returns `data: null`, the reader opens paused at word 0, `300 wpm`, and the first action (for example **Next word**) issues a save.
- [ ] A first visit opens paused at word 0, 1 word at a time, `300 wpm`; playback does not start until **Play** is pressed, and merely opening the book issues no position save.
- [ ] At 300 wpm and 1 word, a word with no terminal punctuation stays on screen 200 ms before the next flash appears, and a word ending in `.` stays 400 ms (tolerance ±20 ms); the same doubling applies to `!`, `?`, `;`, `:`, and to `."` and `.)`.
- [ ] At 100 wpm and 4 words, a flash stays 2,400 ms; at 1000 wpm and 1 word, 60 ms.
- [ ] A word ending in `,` has no extended hold; a non-final word in a multi-word flash ending in `.` does not extend the hold, but a final word ending in `.` does.
- [ ] The flash area exposes the flashed text as three parts — text before the focus letter, the focus letter, text after it — which concatenate to the flashed text, with the focus part exactly one character at index 0 for `a`, 1 for `word`, 1 for `house`, and 4 for `wonderful!`; for two-word flashes the index is computed over the joined text (`a b` → index 0; `big dog` → index 2).
- [ ] In a browser end-to-end check at one fixed viewport width, for 5 consecutive words of lengths 1, 4, 5, 9, and 12 characters, the focus letter's center x-position is the same within 1 px, and likewise at 2, 3, and 4 words at a time; the focus letter's computed font weight is greater than its neighbors'; and a 60-character word is fully visible with `document.documentElement.scrollWidth` no greater than `clientWidth`.
- [ ] **Faster** raises speed by exactly 50 up to 1000 and is then disabled; **Slower** lowers by exactly 50 down to 100 and is then disabled; the current value is shown as `{n} wpm`.
- [ ] The words-at-a-time control offers exactly 1, 2, 3, and 4; selecting 3 flashes three consecutive words and advances the position by 3.
- [ ] The **Chapters** control lists every chapter, marks the current one, and choosing one moves the current word to that chapter's first word without changing play state.
- [ ] **Back one sentence** from mid-sentence moves to that sentence's first word; pressed again from a sentence's first word it moves to the previous sentence's first word; at word 0 it stays at word 0.
- [ ] While paused, **Next word** and **Previous word** change the current word by exactly 1 at 1, 2, 3, and 4 words at a time; both are disabled while playing; Previous is disabled at word 0 and Next at the last word.
- [ ] Playback pauses when the page becomes hidden.
- [ ] On reaching the last word playback stops and the reader shows `End of book. You finished {title}.`; pressing **Play** then starts again at word 0.
- [ ] Opening a book at a saved `finished` position paused on the last word and pressing **Play** starts again at word 0.
- [ ] Space toggles Play/Pause and, while paused, the arrow keys step, when focus is on the page body; with focus in a text field, on a button, or on a link, Space and the arrow keys do not trigger Play/Pause or stepping.
- [ ] The flash region is not a live region, so the flashed word is not announced on every change during playback.

### Reader — pause view and notes

- [ ] When paused, the paragraph containing the current word is shown with the current word marked `aria-current="true"` (and styled), and a visible (non-hover) add-note control.
- [ ] Pressing the add-note control opens the same editor with **Save Note** and **Cancel** as on an article paragraph.
- [ ] Saving a note sends `POST /entries/annotate` with `contentType: "book"`, `contentRef: "content/books/<bookId>.json"`, the book title as `contentTitle`, `blockId` equal to that paragraph's `index`, and the active project's `projectId`.
- [ ] After saving, the note appears inline below the paused paragraph, and the entry appears on the dashboard with the book title.
- [ ] A past book entry shows the block label `¶ {blockId + 1}`; following its link opens `/books/<bookId>?paragraph=<blockId>` paused on that paragraph with the paragraph's text visible.
- [ ] A dashboard "Study Today →" for a book entry opens `/books/<bookId>`.
- [ ] While the editor is open, **Play** is disabled and `Save or cancel your note to keep reading.` is shown.
- [ ] Opening `?paragraph=<index>` issues no position save until **Play** is pressed; stepping, back-one-sentence, and chapter jump in that state issue no save; after **Play** is pressed saves follow FR 48. A non-integer or out-of-range value is ignored.
- [ ] Notes use the active project at the time of saving; switching project and saving a second note on the same book records the new `projectId`.

### Reading position

- [ ] Pausing then reloading the page restores the same `wordIndex` and `wpm`, with the chapter shown being the one that contains it.
- [ ] A position saved from one device is what the next load of that book on another device shows (the second load returns the saved `wordIndex` and `wpm`).
- [ ] During 30 seconds of continuous playback at least 3 position saves are issued and no more than 1 per second; a save is also issued when **Play** is pressed.
- [ ] A save is issued immediately on pause, step, chapter jump, back-one-sentence, speed change, and when the page becomes hidden.
- [ ] While a save request is pending, `Saving your place…` is shown and **Play**, **Pause**, and all other controls remain operable.
- [ ] When a save request fails, `Couldn't save your place. It's kept on this device.` is shown, playback is not interrupted, and the save is retried on the next position change.
- [ ] A save that returns `422` shows the same `Couldn't save your place. It's kept on this device.`
- [ ] A save that returns `404` shows `This book is no longer on the shelf.`, discards the local copy, and navigates to `/books`, where that message is shown.
- [ ] After a failed save, the next successful save clears the message.
- [ ] With an unsynced local copy built on the current saved position, opening the book shows the local position and `Opened from this device — syncing your place.`, and issues a save.
- [ ] With an unsynced local copy built on an older saved position (the saved `updatedAt` has since changed), opening the book shows the saved position, discards the local copy, and shows no message about it.
- [ ] `PUT` with `wordIndex` equal to the first word of chapter 2 returns `chapter: 2`; with the word just before it, `chapter: 1`.
- [ ] `PUT` with `wordsInFlash` such that `wordIndex + wordsInFlash ≥ totalWords` returns `finished: true`; otherwise `finished: false`.
- [ ] A reading position for one user is not returned to a different user for the same book.
- [ ] Changing the active project does not change the saved reading position for any book.
- [ ] The words-at-a-time setting set on one device is not applied on another device.

### Security

- [ ] Unauthenticated `POST /books/import/upload-url`, `POST /books/import`, `GET /books/reading`, `GET /books/:bookId/position`, `PUT /books/:bookId/position`, `POST /books/:bookId/hide`, and `POST /books/:bookId/restore` each return `401`.
- [ ] A signed-out visitor opening `/books` or `/books/<bookId>` gets the same login redirect and behavior as `/articles`.
- [ ] `PUT /books/:bookId/position` takes the user from the session; the request has no `userId` field and writes only under that user's `users/<userId>/reading/` prefix.
- [ ] `PUT` with `wordIndex` equal to `totalWords`, `wordIndex` of −1, `wpm` of 99 or 1001, or `wordsInFlash` of 0 or 5 returns `422` with the offending key in `fields`.
- [ ] `GET /books/:bookId/position` with a `bookId` that is not 64 lowercase hex returns `422`.
- [ ] `POST /entries/annotate` with `contentType: "book"` and a `contentRef` that is not `content/books/<bookId>.json` returns `422`.
- [ ] A book title or author containing `<script>` renders as literal text.
- [ ] Neither file contents nor note text appears in application logs for any `/books` route.
- [ ] The position routes' responses are not served from the content cache (a position saved on one device is returned by an immediately following read).

### Edge cases

- [ ] A book imported by one user appears on the shelf of a second signed-in user with `Not started` for that user, and the second user's import of the same file returns `DUPLICATE` with `hasSavedPosition: false`.
- [ ] Two simultaneous imports of the same file both return the same `bookId` and leave one shelf row.
- [ ] If the book file exists but its index entry does not, importing the same file adds the entry and returns `DUPLICATE`.
- [ ] A fixture book of 5 MiB of source text opens with exactly one request for book content (no per-chapter or per-paragraph book requests) and exactly one request for the saved position.
- [ ] Existing article and scripture annotation, dashboard, and note-history tests continue to pass with `contentType` extended.

---

## Non-Functional Requirements

- **Performance**: Opening a book of up to 5 MiB of source text needs one book-content request and one position request, issued in parallel. Target: the first word shows within 3 seconds at p95 on a 50 Mbps connection (measured in a browser end-to-end run, not in unit tests). Importing a 5 MiB file completes within 15 seconds at p95 from choosing the file to arriving at the reader. A position save returns within 500 ms at p95. Average playback pace over any 10 seconds of foreground playback is within 5% of the selected speed.
- **Security**: Every write and every per-user read goes through the existing authenticated API. Book and index JSON are read the same way article JSON is (from the content cache, not gated per request); the shelf and reader routes sit behind the existing signed-in session in the SPA. Reading positions are never served from the content cache (ADR 2026-12-18). File bytes and note text are not logged. The import step accepts only keys it issued the pattern for (`tmp/books/<uuid>.txt`).
- **Cost**: No new database, no new always-on service, no catalog dependency. New per-use cost is one API call per import step, per hide/restore, and per throttled position save; a one-hour reading session issues at most about 360 saves. One cache invalidation of `content/books/index.json` per import, hide, and restore, matching articles. Abandoned temporary uploads expire within one day.
- **Availability**: Reading is not interrupted by a failed position save. A failed index update after a book write is repairable by importing the same file again.
- **Accessibility**: All controls are real, labeled controls operable by keyboard; the focus letter and the current word in the paused paragraph are marked by more than color; the flash area does not animate between words (no fades or slides) and is not a live region.
- **Internationalization**: Text is UTF-8 and may include non-Latin scripts. Word counting, the focus letter, and sentence detection are specified for whitespace-separated text; languages written without spaces are not a goal. Dates in note views follow the existing date-handling rules.
- **Storage growth**: Book files are write-once; the shared prefix grows by at most the cleaned-text size (about 2× including the paragraph structure) per distinct book.

---

## Out of Scope

This spec intentionally does not cover:
- Live Project Gutenberg or any other catalog integration: browsing, searching, or downloading from the web, or any outbound request from the app.
- Importing EPUB, HTML, PDF, or any format other than a UTF-8 plain-text file.
- RSVP for scripture chapters or articles.
- Speed-training drills and comprehension quizzes.
- Accounts or login changes beyond the existing login.
- Native mobile apps.
- Full-text search across or within books.
- Sharing notes between users.
- Deleting shared book bytes (`content/books/<bookId>.json`), and any deletion of books, notes, or positions. Hide/restore on the shelf is the only removal-like action.
- Poetry- or play-specific layout (verse and indented lines keep their line breaks in the paused paragraph; nothing else).
- Chapter detection beyond `CHAPTER` plus an Arabic or Roman numeral: `CHAPTER ONE` (number words), `BOOK`, `PART`, and other heading words do not start a chapter.
- Stripping front matter after the start marker (title page, credits, contents) from the body.
- A note-history rail or past-notes panel on the book reader page.
- Editing a book's title or author after import.
- Per-user hiding (hide state is shared, like archived articles).
- Per-project reading position, and syncing the words-at-a-time setting.
- A hide or restore action on the reader page.
- Bookmarks, highlights, or a table of contents beyond the chapter jump control.

---

## Open Questions

None. Line-break rule, hold factors, scene-break length, speed step, re-import of a hidden book, shared hide state, chapter forms, import transport, and position handling are all decided and stated as requirements above.
