# ADR: Books as a Third Content Type, with API-Served Reading Position

**Date**: 2026-12-18
**Status**: Accepted
**Spec**: [book-rsvp-reader](../specs/book-rsvp-reader.md)

## Context

The app preserves two kinds of source content: scripture (pre-loaded, per chapter) and articles (imported, one JSON file each). The owner wants to import a plain-text book (typically downloaded from Project Gutenberg) and read it with rapid serial visual presentation (RSVP), with journal notes tied to paragraphs and a reading position that follows them across devices.

A book is not an article. It is far longer (up to 5 MiB of source text), it is read in order rather than browsed, and it needs a saved place. It also introduces one thing no existing content has: a small per-user value that changes every few seconds while reading.

The constitution's storage layout and its rule that reads go through the content cache (CloudFront) have no place for either.

## Decision

1. **Book JSON is shared, immutable, content-addressed content.** A book is stored at `content/books/<bookId>.json`, where `bookId` is the SHA-256 (lowercase hex) of the cleaned book text. It is written once (`If-None-Match: *`) and never modified or deleted. It is `scope: "shared"` under [ADR 2026-10-01 shared-scope-for-imports](2026-10-01-shared-scope-for-imports.md): every signed-in user sees every import. It is read through the content cache exactly as article JSON is. A shared, mutable `content/books/index.json` lists books for the shelf and carries a `hidden` flag, the same mechanism as the article index and archive.

2. **Reading position lives at `users/<userId>/reading/<bookId>.json`.** It is per user and per book, written only by that user's session, independent of the active project, and not stored inside the book file.

3. **`contentType` gains `"book"`.** A note on a book is an ordinary journal entry with `contentType: "book"`, `contentRef: content/books/<bookId>.json`, and `blockId` equal to the 0-based paragraph index across the whole book. No new entry type, no new index.

4. **Reading position is read and written through the authenticated API, not the content cache.** This is an explicit exception to the constitution's "reads go straight to S3 via CloudFront; writes go through Lambda". A cached position would be stale: a Reader who pauses on one device and opens the book on another would be shown an older place, and invalidating the cache on every position save would cost far more than the saves themselves. The position is therefore fetched with an authenticated API call and is never placed on a cached path. This exception covers `users/<userId>/reading/` only; all other per-user reads (entries, index) are unchanged.

5. **Imports use a two-step presigned upload to a temporary prefix.** The browser requests an upload URL, sends the file directly to `tmp/books/<uuid>.txt`, then asks the API to parse and store the book. This matches the existing PDF extraction flow and avoids the API's request-size ceiling for files up to 5 MiB. The temporary object is deleted after the import, and a lifecycle rule expires abandoned objects under `tmp/` within one day.

## Rationale

- **Content addressing already gives free deduplication** and cache-forever semantics. Hashing the cleaned body (not the header, title, or file name) means the same text from two downloads is one book.
- **Position separated from the book** keeps the book file immutable and shareable while position stays private and cheap to rewrite.
- **API-served position** costs one small authenticated call per save or load; the alternative (cached position) is incorrect across devices, and the alternative (cache invalidation per save) is wasteful.
- **Reusing `contentType`/`blockId`/entry machinery** means notes, dashboard, and past entries need only small deltas, listed in the spec's Amends section.

## Consequences

- **Storage layout** gains: `content/books/<bookId>.json`, `content/books/index.json`, `users/<userId>/reading/<bookId>.json`, and the temporary `tmp/books/<uuid>.txt`. `constitution.md` is not edited in feature work; this ADR is the amendment record for the storage layout and the cache-read exception, and the owner can fold it into `constitution.md` separately.
- **Hide state is shared**, as article archive state is. A hide is visible to every user. Revisit if the app gains users who should not affect each other's shelf.
- **Cost shape is unchanged**: no new database, no new always-on service. New per-use cost is one API call per import step, per hide/restore, and per throttled position save, plus one cache invalidation of `content/books/index.json` per import, hide, or restore.
- **Shared third-party text**: books are copyrighted or public-domain texts the owner downloaded; the non-commercial commitment in the 2026-10-01 ADR applies equally. The app never contacts gutenberg.org or any catalog, and no screen is branded "Project Gutenberg".
- **Existing content is unaffected**: no backfill. The `contentType` enum change must be applied wherever it is validated (see the spec's Amends section).
- **Book bytes are never deleted** by any feature in the spec; hiding is the only removal-like action.
