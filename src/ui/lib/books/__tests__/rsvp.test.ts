import { describe, it, expect } from "vitest";
import {
  backOneSentence,
  chapterOfWord,
  endsSentence,
  endsWithLongPause,
  focusIndex,
  holdMs,
  paragraphOfWord,
  paragraphWords,
  parseParagraphParam,
  segmentParagraph,
  splitFocus,
} from "../rsvp";

describe("holdMs (FR 36)", () => {
  it("is 200 ms at 300 wpm for a plain word and 400 ms when it ends a sentence", () => {
    expect(holdMs(["word"], 300)).toBeCloseTo(200, 5);
    expect(holdMs(["word."], 300)).toBeCloseTo(400, 5);
  });

  it.each(["end!", "end?", "end;", "end:", 'said."', "(end.)", "end.”", "end?)"])("doubles for %s", (w) => {
    expect(holdMs([w], 300)).toBeCloseTo(400, 5);
  });

  it("does not extend the hold for a comma or earlier punctuation in the flash", () => {
    expect(holdMs(["word,"], 300)).toBeCloseTo(200, 5);
    expect(holdMs(["one.", "two", "three"], 300)).toBeCloseTo(600, 5);
    expect(holdMs(["one", "two", "three."], 300)).toBeCloseTo(1200, 5);
  });

  it("scales by words and speed", () => {
    expect(holdMs(["a", "b", "c", "d"], 100)).toBeCloseTo(2400, 5);
    expect(holdMs(["a"], 1000)).toBeCloseTo(60, 5);
  });
});

describe("focus letter (FR 33)", () => {
  it.each([
    ["a", 0],
    ["word", 1],
    ["house", 1],
    ["wonderful!", 4],
    ["a b", 0],
    ["big dog", 2],
  ])("%s → index %i", (text, index) => {
    expect(focusIndex(Array.from(text).length)).toBe(index);
    const parts = splitFocus(text);
    expect(Array.from(parts.before).length).toBe(index);
    expect(Array.from(parts.focus).length).toBe(1);
    expect(parts.before + parts.focus + parts.after).toBe(text);
  });

  it("returns empty parts for an empty flash", () => {
    expect(splitFocus("")).toEqual({ before: "", focus: "", after: "" });
  });
});

describe("sentence helpers (FR 39)", () => {
  it("treats Mr. as a sentence end and ignores closing quotes", () => {
    expect(endsSentence("Mr.")).toBe(true);
    expect(endsSentence('now?"')).toBe(true);
    expect(endsSentence("later;")).toBe(false);
    expect(endsWithLongPause("later;")).toBe(true);
  });

  const words = "One two three. Four five six. Seven eight".split(" ");

  it("moves to the first word of the current sentence from mid-sentence", () => {
    expect(backOneSentence(words, 5)).toBe(3);
  });
  it("moves to the previous sentence from a sentence start", () => {
    expect(backOneSentence(words, 3)).toBe(0);
    expect(backOneSentence(words, 6)).toBe(3);
  });
  it("stays at word 0", () => {
    expect(backOneSentence(words, 0)).toBe(0);
  });
});

describe("paragraph and chapter lookup", () => {
  const paragraphs = [
    { index: 0, text: "a b", firstWord: 0, wordCount: 2 },
    { index: 1, text: "c d e", firstWord: 2, wordCount: 3 },
    { index: 2, text: "f", firstWord: 5, wordCount: 1 },
  ];
  const chapters = [
    { index: 0, title: "Opening", firstWord: 0, firstParagraph: 0 },
    { index: 1, title: "CHAPTER I.", firstWord: 2, firstParagraph: 1 },
  ];
  it("finds the containing paragraph and chapter", () => {
    expect(paragraphOfWord(paragraphs, 1).index).toBe(0);
    expect(paragraphOfWord(paragraphs, 2).index).toBe(1);
    expect(paragraphOfWord(paragraphs, 5).index).toBe(2);
    expect(chapterOfWord(chapters, 1).index).toBe(0);
    expect(chapterOfWord(chapters, 4).index).toBe(1);
  });
});

describe("paragraph words and pause-view segments", () => {
  it("skips tokens with no letter or digit", () => {
    expect(paragraphWords("He said -- go now")).toEqual(["He", "said", "go", "now"]);
  });

  it("marks the nth word, skipping non-word tokens and keeping line breaks", () => {
    const text = "Roses\nare -- red";
    expect(segmentParagraph(text, 0)).toEqual({ before: "", current: "Roses", after: "\nare -- red" });
    expect(segmentParagraph(text, 2)).toEqual({ before: "Roses\nare -- ", current: "red", after: "" });
  });
});

describe("?paragraph= query (FR 52)", () => {
  it("accepts an integer inside the book", () => {
    expect(parseParagraphParam("0", 5)).toBe(0);
    expect(parseParagraphParam("4", 5)).toBe(4);
  });
  it.each([null, "", "abc", "-1", "1.5", "5", "99999999999999999999", " 2"])("ignores %s", (v) => {
    expect(parseParagraphParam(v, 5)).toBeNull();
  });
});
