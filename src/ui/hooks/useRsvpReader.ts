import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, putBookPosition } from "../lib/api-client";
import { COPY } from "../lib/books/copy";
import {
  discardLocalCopy,
  NOTICE_KEY,
  readLocalCopy,
  readWordsAtATime,
  resolveOpenState,
  writeLocalCopy,
  writeWordsAtATime,
} from "../lib/books/local-copy";
import {
  SCENE_BREAK_MS,
  WPM_STEP,
  backOneSentence,
  bookWords,
  clampWpm,
  holdMs,
  paragraphOfWord,
} from "../lib/books/rsvp";
import type { Book, ReadingPosition } from "../lib/books/types";

const PERIODIC_SAVE_MS = 10_000;
const RETRY_SAVE_MS = 30_000;
const MIN_SAVE_GAP_MS = 1_000;

type Kind = "play" | "pause" | "step" | "jump" | "sentence" | "speed";

interface Options {
  book: Book;
  saved: ReadingPosition | null;
  userId: string | undefined;
  /** Index from `?paragraph=`, already validated; null when absent or invalid. */
  paragraphParam: number | null;
  onBookGone: () => void;
}

interface Pos {
  wordIndex: number;
  wpm: number;
  size: number;
}

/**
 * Playback, stepping, speed and position-saving for the RSVP reader. Opening a
 * book never saves; saving becomes allowed on the Reader's first action (or,
 * when opened from a `?paragraph=` link, on Play) — spec FR 48.
 */
export function useRsvpReader({ book, saved, userId, paragraphParam, onBookGone }: Options) {
  const { bookId, totalWords } = book;
  const words = useMemo(() => bookWords(book.paragraphs), [book.paragraphs]);

  // Computed once per mount (the reader is mounted only after the position result is in).
  const [init] = useState(() => {
    const open = resolveOpenState(saved, readLocalCopy(userId, bookId), totalWords);
    const paragraphMode = paragraphParam !== null;
    const startWord = paragraphMode ? book.paragraphs[paragraphParam]!.firstWord : open.wordIndex;
    return { open, paragraphMode, startWord, hadPosition: saved !== null || open.fromLocal };
  });

  const [wordIndex, setWordIndex] = useState(init.startWord);
  const [wpm, setWpm] = useState(init.open.wpm);
  const [wordsAtATime, setWordsAtATimeState] = useState(readWordsAtATime);
  const [flashSize, setFlashSize] = useState(wordsAtATime);
  const [playing, setPlaying] = useState(false);
  const [blankUntil, setBlankUntil] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const [started, setStarted] = useState(init.hadPosition);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [syncingFromDevice, setSyncingFromDevice] = useState(init.open.fromLocal);

  // Refs read by timers and save calls so they never act on stale values.
  const wpmRef = useRef(wpm);
  const wordsAtATimeRef = useRef(wordsAtATime);
  const savingAllowed = useRef(false);
  const paragraphMode = useRef(init.paragraphMode);
  const inFlight = useRef(false);
  const pending = useRef(false);
  const latest = useRef<Pos | null>(null);
  const lastAttempt = useRef(0);
  const basedOn = useRef<string | null>(saved?.updatedAt ?? null);
  const unmounted = useRef(false);
  const onBookGoneRef = useRef(onBookGone);
  const activeSize = playing ? flashSize : wordsAtATime;
  const live = useRef({ wordIndex, wpm, size: activeSize, playing, blankUntil });

  useLayoutEffect(() => {
    live.current = { wordIndex, wpm, size: activeSize, playing, blankUntil };
    onBookGoneRef.current = onBookGone;
  });

  const save = useCallback(
    async (pos: Pos, force = false): Promise<void> => {
      if (!savingAllowed.current && !force) return;
      latest.current = pos;
      if (inFlight.current) {
        pending.current = true;
        return;
      }
      inFlight.current = true;
      setSaving(true);
      try {
        do {
          pending.current = false;
          const p = latest.current;
          if (!p) break;
          lastAttempt.current = Date.now();
          // Written first so a 401 redirect or a crash still leaves the place on this device.
          writeLocalCopy(userId, bookId, { wordIndex: p.wordIndex, wpm: p.wpm, synced: false, basedOn: basedOn.current });
          try {
            const res = await putBookPosition(bookId, {
              wordIndex: p.wordIndex,
              wpm: p.wpm,
              wordsInFlash: Math.min(4, Math.max(1, p.size)),
            });
            basedOn.current = res.updatedAt;
            writeLocalCopy(userId, bookId, { wordIndex: p.wordIndex, wpm: p.wpm, synced: true, basedOn: res.updatedAt });
            if (!unmounted.current) setSaveFailed(false);
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
              discardLocalCopy(userId, bookId);
              try {
                sessionStorage.setItem(NOTICE_KEY, COPY.noLongerOnShelf);
              } catch {
                // ignore
              }
              onBookGoneRef.current();
              return;
            }
            if (!unmounted.current) setSaveFailed(true); // network, server error or 422
          }
        } while (pending.current);
      } finally {
        inFlight.current = false;
        if (!unmounted.current) {
          setSaving(false);
          setSyncingFromDevice(false);
        }
      }
    },
    [bookId, userId]
  );

  const currentPos = useCallback((): Pos => {
    const l = live.current;
    return { wordIndex: l.wordIndex, wpm: l.wpm, size: l.size };
  }, []);

  /** Marks the Reader's first action; a `?paragraph=` visit only counts Play. */
  const noteAction = useCallback((kind: Kind) => {
    if (paragraphMode.current && kind !== "play") return;
    savingAllowed.current = true;
    setStarted(true);
  }, []);

  // Opened from an unsynced device copy: retry the save right away.
  const didInitialSync = useRef(false);
  useEffect(() => {
    if (!init.open.fromLocal || didInitialSync.current) return;
    didInitialSync.current = true;
    void save({ wordIndex: init.startWord, wpm: init.open.wpm, size: wordsAtATimeRef.current }, true);
  }, [init, save]);

  // An older device copy never overwrites a newer saved position.
  useEffect(() => {
    if (init.open.discardLocal) discardLocalCopy(userId, bookId);
  }, [init, userId, bookId]);

  // Playback clock.
  useEffect(() => {
    if (!playing) return;
    if (blankUntil !== null) {
      const t = setTimeout(() => {
        setWordIndex(blankUntil);
        setBlankUntil(null);
      }, SCENE_BREAK_MS);
      return () => clearTimeout(t);
    }
    const size = Math.min(flashSize, totalWords - wordIndex);
    const hold = holdMs(words.slice(wordIndex, wordIndex + size), wpmRef.current);
    const t = setTimeout(() => {
      const next = wordIndex + size;
      if (next >= totalWords) {
        setPlaying(false);
        setEnded(true);
        void save({ wordIndex, wpm: wpmRef.current, size });
        return;
      }
      setFlashSize(wordsAtATimeRef.current);
      const p = paragraphOfWord(book.paragraphs, next);
      if (p.sceneBreakBefore && p.firstWord === next) setBlankUntil(next);
      else setWordIndex(next);
    }, hold);
    return () => clearTimeout(t);
  }, [playing, wordIndex, flashSize, blankUntil, words, totalWords, book.paragraphs, save]);

  // At least one save every 10 s of continuous playback.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => void save(currentPos()), PERIODIC_SAVE_MS);
    return () => clearInterval(id);
  }, [playing, save, currentPos]);

  // After a failed save: retry every 30 s and on the next position change (never faster than 1/s).
  useEffect(() => {
    if (!saveFailed) return;
    const id = setInterval(() => void save(currentPos()), RETRY_SAVE_MS);
    return () => clearInterval(id);
  }, [saveFailed, save, currentPos]);
  useEffect(() => {
    if (saveFailed && Date.now() - lastAttempt.current >= MIN_SAVE_GAP_MS) void save(currentPos());
    // Only a position change should trigger the retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordIndex]);

  const pause = useCallback(() => {
    const l = live.current;
    if (!l.playing) return;
    // Pausing during a scene-break blank lands on the flash that was about to appear.
    const at = l.blankUntil ?? l.wordIndex;
    setPlaying(false);
    setBlankUntil(null);
    setWordIndex(at);
    noteAction("pause");
    void save({ wordIndex: at, wpm: l.wpm, size: l.size });
  }, [noteAction, save]);

  // Playback pauses, and the place is saved, when the page becomes hidden.
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) return;
      if (live.current.playing) pause();
      else void save(currentPos());
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [pause, save, currentPos]);

  // Best-effort final save when leaving the page mid-read.
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (live.current.playing) void save(currentPosFrom(live.current));
    };
  }, [save]);

  const atEnd = wordIndex + activeSize >= totalWords;

  const play = useCallback(() => {
    const l = live.current;
    if (l.playing) return;
    const start = l.wordIndex + wordsAtATimeRef.current >= totalWords ? 0 : l.wordIndex;
    setWordIndex(start);
    setFlashSize(wordsAtATimeRef.current);
    setEnded(false);
    setBlankUntil(null);
    setPlaying(true);
    noteAction("play");
    void save({ wordIndex: start, wpm: l.wpm, size: wordsAtATimeRef.current });
  }, [totalWords, noteAction, save]);

  const moveTo = useCallback(
    (target: number, kind: Kind) => {
      const l = live.current;
      const to = Math.min(Math.max(0, target), totalWords - 1);
      setWordIndex(to);
      setBlankUntil(null);
      setEnded(false);
      noteAction(kind);
      void save({ wordIndex: to, wpm: l.wpm, size: l.size });
    },
    [totalWords, noteAction, save]
  );

  const nextWord = useCallback(() => moveTo(live.current.wordIndex + 1, "step"), [moveTo]);
  const previousWord = useCallback(() => moveTo(live.current.wordIndex - 1, "step"), [moveTo]);
  const backSentence = useCallback(
    () => moveTo(backOneSentence(words, live.current.wordIndex), "sentence"),
    [moveTo, words]
  );
  const jumpToChapter = useCallback(
    (chapterIndex: number) => {
      const chapter = book.chapters[chapterIndex];
      if (chapter) moveTo(chapter.firstWord, "jump");
    },
    [book.chapters, moveTo]
  );

  const changeSpeed = useCallback(
    (delta: number) => {
      const l = live.current;
      const next = clampWpm(l.wpm + delta);
      if (next === l.wpm) return;
      wpmRef.current = next;
      setWpm(next);
      noteAction("speed");
      void save({ wordIndex: l.wordIndex, wpm: next, size: l.size });
    },
    [noteAction, save]
  );
  const faster = useCallback(() => changeSpeed(WPM_STEP), [changeSpeed]);
  const slower = useCallback(() => changeSpeed(-WPM_STEP), [changeSpeed]);

  const setWordsAtATime = useCallback((n: number) => {
    wordsAtATimeRef.current = n;
    setWordsAtATimeState(n);
    writeWordsAtATime(n);
  }, []);

  const visibleSize = Math.min(activeSize, totalWords - wordIndex);
  const flashWords = blankUntil !== null ? [] : words.slice(wordIndex, wordIndex + visibleSize);

  return {
    words,
    wordIndex,
    wpm,
    wordsAtATime,
    playing,
    ended,
    started,
    saving,
    saveFailed,
    syncingFromDevice,
    openedParagraph: init.paragraphMode,
    flashWords,
    flashSize: visibleSize,
    atEnd,
    play,
    pause,
    nextWord,
    previousWord,
    backSentence,
    jumpToChapter,
    faster,
    slower,
    setWordsAtATime,
  };
}

function currentPosFrom(l: { wordIndex: number; wpm: number; size: number }): Pos {
  return { wordIndex: l.wordIndex, wpm: l.wpm, size: l.size };
}
