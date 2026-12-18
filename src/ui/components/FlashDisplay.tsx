import { useLayoutEffect, useRef, useState } from "react";
import { splitFocus } from "../lib/books/rsvp";

const BASE_FONT_PX = 44;
const SIDE_PADDING_PX = 8;

interface Props {
  /** The flashed words; empty renders a blank flash area. */
  words: readonly string[];
}

/**
 * The single fixed flash area (FR 32–33). Text is split into before / focus /
 * after and laid out on a three-column grid whose middle column is the focus
 * character, so that character sits on one fixed vertical axis. The focus
 * letter is bold as well as colored. There is no animation and the region is
 * deliberately not a live region.
 */
export function FlashDisplay({ words }: Props) {
  const text = words.join(" ");
  const { before, focus, after } = splitFocus(text);
  const containerRef = useRef<HTMLDivElement>(null);
  const beforeRef = useRef<HTMLSpanElement>(null);
  const focusRef = useRef<HTMLSpanElement>(null);
  const afterRef = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const fit = () => {
      const s = scaleRef.current;
      const need = Math.max(beforeRef.current?.offsetWidth ?? 0, afterRef.current?.offsetWidth ?? 0) / s;
      const focusWidth = (focusRef.current?.offsetWidth ?? 0) / s;
      const room = container.clientWidth / 2 - SIDE_PADDING_PX;
      // Each side must fit in room − half the focus glyph; solve for the scale.
      const next = need + focusWidth / 2 > room ? Math.max(0.1, room / (need + focusWidth / 2)) : 1;
      if (Math.abs(next - s) > 0.001) {
        scaleRef.current = next;
        setScale(next);
      }
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, [before, focus, after]);

  return (
    <div
      ref={containerRef}
      data-testid="flash"
      className="grid h-36 w-full select-none items-center overflow-hidden rounded-lg border border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      style={{
        gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
        fontFamily: "Georgia, 'Times New Roman', serif",
        fontSize: `${BASE_FONT_PX * scale}px`,
        lineHeight: 1.2,
      }}
    >
      <span ref={beforeRef} data-testid="flash-before" className="justify-self-end whitespace-pre">
        {before}
      </span>
      <span
        ref={focusRef}
        data-testid="flash-focus"
        className="whitespace-pre font-bold text-red-600 dark:text-red-400"
      >
        {focus}
      </span>
      <span ref={afterRef} data-testid="flash-after" className="justify-self-start whitespace-pre">
        {after}
      </span>
    </div>
  );
}
