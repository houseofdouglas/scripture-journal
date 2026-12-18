import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useJournalEntry } from "../lib/queries/entry";
import { blockExcerpt } from "../lib/block-excerpt";
import { blockLabel } from "../lib/note-history";
import { bookParagraphPath, bookReaderPath, titleFromBookJson } from "../lib/book-content";
import { BlockKindSchema, type BlockKind, type ContentType } from "../../types";

interface LoadedContent {
  blockMap: Map<number, string>;
  /** Book title from the book file. Null for scripture and articles, and when a book title cannot be read. */
  title: string | null;
}

/** Fetch the content JSON for a given contentRef path and return a blockId→text map. */
async function fetchLoadedContent(contentRef: string, contentType: ContentType): Promise<LoadedContent> {
  const empty: LoadedContent = { blockMap: new Map(), title: null };
  const res = await fetch(`/${contentRef}`);
  if (!res.ok) return empty;
  const data = (await res.json()) as Record<string, unknown>;
  const blockMap = new Map<number, string>();
  if (contentType === "scripture") {
    const verses = data.verses as Array<{ number: number; text: string }> | undefined;
    verses?.forEach((v) => blockMap.set(v.number, v.text));
    return { blockMap, title: null };
  }
  if (contentType === "book") {
    return bookContent(data);
  }
  const paragraphs = Array.isArray(data.paragraphs) ? (data.paragraphs as unknown[]) : [];
  paragraphs.forEach((raw) => {
    const p = toExcerptBlock(raw);
    if (p) blockMap.set(p.index, blockExcerpt(p));
  });
  return { blockMap, title: null };
}

/** Paragraph text and title from a parsed book file. */
function bookContent(data: unknown): LoadedContent {
  const blockMap = new Map<number, string>();
  if (typeof data !== "object" || data === null) return { blockMap, title: null };
  const paragraphs = "paragraphs" in data && Array.isArray(data.paragraphs) ? data.paragraphs : [];
  for (const raw of paragraphs) {
    if (typeof raw !== "object" || raw === null) continue;
    const index = "index" in raw ? raw.index : undefined;
    const text = "text" in raw ? raw.text : undefined;
    if (typeof index !== "number" || typeof text !== "string") continue;
    blockMap.set(index, text);
  }
  return { blockMap, title: titleFromBookJson(data) };
}

/**
 * Lenient per-block read: only `index` and `text` are required, and `kind` is
 * honoured only when it is a known kind (absent/unknown → unprefixed text), so
 * older articles without `kind` keep working and one odd block can't drop the rest.
 */
function toExcerptBlock(raw: unknown): { index: number; text: string; kind?: BlockKind } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { index, text, kind } = raw as Record<string, unknown>;
  if (typeof index !== "number" || typeof text !== "string") return null;
  const parsedKind = BlockKindSchema.safeParse(kind);
  return parsedKind.success ? { index, text, kind: parsedKind.data } : { index, text };
}

export function PastEntryPage() {
  const { entryId } = useParams<{ entryId: string }>();

  const { data: entry, isLoading, isError } = useJournalEntry(entryId);

  const { data: loaded } = useQuery({
    queryKey: ["blockMap", entry?.contentRef, entry?.contentType],
    queryFn: () => fetchLoadedContent(entry!.contentRef, entry!.contentType),
    enabled: Boolean(entry),
    staleTime: Infinity,
  });
  const blockMap = loaded?.blockMap;

  if (isLoading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-4 w-32 rounded bg-gray-200 dark:bg-gray-700" />
        <div className="h-8 w-64 rounded bg-gray-200 dark:bg-gray-700" />
        <div className="h-4 w-full rounded bg-gray-200 dark:bg-gray-700" />
      </div>
    );
  }

  if (isError || !entry) {
    return (
      <div>
        <p className="text-gray-600 dark:text-gray-400">Entry not found.</p>
        <Link to="/" className="text-blue-600 hover:underline dark:text-blue-400">← Dashboard</Link>
      </div>
    );
  }

  const liveUrl = contentRefToRoute(entry.contentRef);
  const displayTitle = entry.contentType === "book" && loaded?.title ? loaded.title : entry.contentTitle;
  const firstBlockId = entry.annotations[0]?.blockId;
  const contentHref =
    entry.contentType === "book" && firstBlockId !== undefined
      ? bookParagraphPath(entry.contentRef, firstBlockId)
      : null;

  const dateLabel = (() => {
    const [yStr, mStr, dStr] = entry.date.split("-");
    const y = +yStr!;
    const m = +mStr!;
    const d = +dStr!;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  })();

  return (
    <div className="mx-auto max-w-2xl">
      <Link to="/" className="mb-4 inline-block text-sm text-blue-600 hover:underline dark:text-blue-400">
        ← Dashboard
      </Link>

      {/* Past entry banner */}
      <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        <strong>Past Entry</strong> — {dateLabel}
        {liveUrl && (
          <span className="ml-4">
            <Link
              to={liveUrl}
              className="font-medium text-amber-900 underline hover:no-underline dark:text-amber-100"
            >
              Study Today →
            </Link>
          </span>
        )}
      </div>

      <h1 className="mb-4 text-xl font-semibold text-gray-700 dark:text-gray-300" style={{ fontFamily: "Georgia, serif" }}>
        {contentHref ? (
          <Link to={contentHref} className="hover:underline">
            {displayTitle}
          </Link>
        ) : (
          displayTitle
        )}
      </h1>

      <p className="mb-6 text-xs text-gray-400 dark:text-gray-500">
        {entry.annotations.length} {entry.annotations.length === 1 ? "annotation" : "annotations"}
      </p>

      {/* Annotations list */}
      <div className="space-y-4">
        {entry.annotations.map((annotation, i) => {
          const blockText = blockMap?.get(annotation.blockId);
          const label = blockLabel(entry.contentType, annotation.blockId);
          const blockHref =
            entry.contentType === "book"
              ? bookParagraphPath(entry.contentRef, annotation.blockId)
              : null;

          return (
            <div key={i} className="rounded-md border border-gray-100 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-900">
              <div className="mb-2 text-xs text-gray-400 dark:text-gray-500">
                {blockHref ? (
                  <Link to={blockHref} className="hover:underline">
                    {label}
                  </Link>
                ) : (
                  label
                )}{" "}
                ·{" "}
                {new Date(annotation.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
              {blockText && (
                <blockquote className="mb-3 border-l-2 border-gray-200 pl-3 text-sm text-gray-500 italic dark:border-gray-600 dark:text-gray-400" style={{ fontFamily: "Georgia, serif" }}>
                  {blockText}
                </blockquote>
              )}
              <p className="text-sm text-gray-800 dark:text-gray-200">{annotation.text}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function contentRefToRoute(contentRef: string): string | null {
  const scriptureMatch = contentRef.match(
    /^content\/scripture\/([^/]+)\/([^/]+)\/(\d+)\.json$/
  );
  if (scriptureMatch) {
    return `/scripture/${scriptureMatch[1]}/${scriptureMatch[2]}/${scriptureMatch[3]}`;
  }

  const articleMatch = contentRef.match(/^content\/articles\/([^/]+)\.json$/);
  if (articleMatch) {
    return `/articles/${articleMatch[1]}`;
  }

  return bookReaderPath(contentRef);
}
