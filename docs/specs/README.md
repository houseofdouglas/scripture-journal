# Specs

Specs are the source of truth. Code is derived from specs.

## Active Specs

| Spec | File | Summary |
|------|------|---------|
| Book Import & RSVP Reader | [book-rsvp-reader.md](book-rsvp-reader.md) | Import a Plain Text UTF-8 book (two-step presigned upload), shelf with progress and hide/restore, RSVP reader (1–4 words, 100–1000 wpm, fixed focus letter), paragraph notes as `contentType: "book"`, per-user reading position served by the API |
| Scripture Browsing | [scripture-browsing.md](scripture-browsing.md) | Browse Standard Works (Work → Book → Chapter), read verse lists, prev/next chapter nav |

## Completed Specs

| Spec | File | Summary | Acceptance Report |
|------|------|---------|---|
| Rich Article Blocks | [rich-article-blocks.md](rich-article-blocks.md) | URL imports keep headings, lists, code, tables, figures (stored, sanitized SVG, original-ratio display) and all loose text as annotatable blocks | [2026-10-02](../plans/completed/rich-article-blocks-acceptance-2026-10-02.md) |
| Note History | [note-history.md](note-history.md) | Muted right-hand rail on chapter/article pages listing past entry dates for that content, with a modal reader and jump-to-verse (delivers FR-92) | [2026-08-30](../plans/completed/note-history-acceptance-2026-08-30.md) |
| PDF Textract Extraction | [pdf-textract-extraction.md](pdf-textract-extraction.md) | Server-side PDF extraction via Textract Layout: presigned S3 upload (≤50 MB), typed-block filtering, preview before import, pdf.js fallback | [2026-07-06](../plans/completed/pdf-textract-extraction-acceptance-2026-07-06.md) |
| Archive Articles | [archive-articles.md](archive-articles.md) | Archive/unarchive an article via a new index flag; kept intact for entries/annotations; "Show archived" toggle on Browse Articles | [2026-07-03](../plans/completed/archive-articles-acceptance-2026-07-03.md) |
| Browse Articles | [browse-articles.md](browse-articles.md) | Card-grid browser at `/articles`, ArticleIndex in S3, CloudFront invalidation on import, client-side search | [2026-05-02](../plans/completed/browse-articles-acceptance-2026-05-02.md) |
| Article Import | [article-import.md](article-import.md) | Import from churchofjesuschrist.org, SHA-256 content-addressing, duplicate/version detection, manual paste fallback | [2026-04-26](../plans/completed/article-import-acceptance-2026-04-26.md) |
| Dashboard | [dashboard.md](dashboard.md) | Entry list (single vs. grouped day cards), calendar view, past entry read-only view | [2026-04-26](../plans/completed/dashboard-acceptance-2026-04-26.md) |
| Annotation | [annotation.md](annotation.md) | Inline "+" note editor, journal entry find-or-create, append-only saves, S3 conditional write with retry | [2026-04-26](../plans/completed/annotation-acceptance-2026-04-26.md) |
| Auth | [auth.md](auth.md) | Login, change password, admin user creation, JWT lifecycle (HS256, 24h, SSM secret) | [2026-04-26](../plans/completed/auth-acceptance-2026-04-26.md) |

## Partial Specs

| Spec | File | Summary | Acceptance Report |
|------|------|---------|---|
| Scripture Browsing | [scripture-browsing.md](scripture-browsing.md) | Browse Standard Works (Work → Book → Chapter), read verse lists, prev/next chapter nav | [2026-04-26](../plans/completed/scripture-browsing-acceptance-2026-04-26.md) |
