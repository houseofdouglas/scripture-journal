// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { stubMemoryLocalStorage } from "../../__tests__/memory-storage";
import {
  discardLocalCopy,
  readLocalCopy,
  readWordsAtATime,
  resolveOpenState,
  writeLocalCopy,
  writeWordsAtATime,
} from "../local-copy";

beforeEach(() => {
  stubMemoryLocalStorage();
});
afterEach(() => vi.unstubAllGlobals());

const SAVED = { wordIndex: 120, wpm: 400, updatedAt: "2026-12-18T10:00:00.000Z" };

describe("resolveOpenState (FR 51)", () => {
  it("opens at the saved position when there is no device copy", () => {
    expect(resolveOpenState(SAVED, null, 1000)).toEqual({ wordIndex: 120, wpm: 400, fromLocal: false, discardLocal: false });
  });

  it("opens at word 0 and 300 wpm when nothing is saved", () => {
    expect(resolveOpenState(null, null, 1000)).toMatchObject({ wordIndex: 0, wpm: 300, fromLocal: false });
  });

  it("opens at an unsynced device copy built on the current saved position", () => {
    const local = { wordIndex: 150, wpm: 350, synced: false, basedOn: SAVED.updatedAt };
    expect(resolveOpenState(SAVED, local, 1000)).toEqual({ wordIndex: 150, wpm: 350, fromLocal: true, discardLocal: false });
  });

  it("opens at an unsynced device copy when none existed then or now", () => {
    const local = { wordIndex: 9, wpm: 300, synced: false, basedOn: null };
    expect(resolveOpenState(null, local, 1000).fromLocal).toBe(true);
  });

  it("discards a device copy built on an older saved position", () => {
    const local = { wordIndex: 150, wpm: 350, synced: false, basedOn: "2026-12-17T10:00:00.000Z" };
    expect(resolveOpenState(SAVED, local, 1000)).toEqual({ wordIndex: 120, wpm: 400, fromLocal: false, discardLocal: true });
  });

  it("discards a device copy when a position now exists but none did before", () => {
    const local = { wordIndex: 5, wpm: 300, synced: false, basedOn: null };
    expect(resolveOpenState(SAVED, local, 1000).discardLocal).toBe(true);
  });

  it("ignores a synced device copy", () => {
    const local = { wordIndex: 150, wpm: 350, synced: true, basedOn: SAVED.updatedAt };
    expect(resolveOpenState(SAVED, local, 1000)).toMatchObject({ wordIndex: 120, fromLocal: false, discardLocal: false });
  });
});

describe("local storage", () => {
  it("round-trips a device copy per user and book", () => {
    writeLocalCopy("u1", "b".repeat(64), { wordIndex: 4, wpm: 300, synced: false, basedOn: null });
    expect(readLocalCopy("u1", "b".repeat(64))).toEqual({ wordIndex: 4, wpm: 300, synced: false, basedOn: null });
    expect(readLocalCopy("u2", "b".repeat(64))).toBeNull();
    discardLocalCopy("u1", "b".repeat(64));
    expect(readLocalCopy("u1", "b".repeat(64))).toBeNull();
  });

  it("keeps words-at-a-time on the device and rejects bad values", () => {
    expect(readWordsAtATime()).toBe(1);
    writeWordsAtATime(3);
    expect(readWordsAtATime()).toBe(3);
    localStorage.setItem("bookWordsAtATime", "9");
    expect(readWordsAtATime()).toBe(1);
  });
});
