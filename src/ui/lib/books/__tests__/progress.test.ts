import { describe, it, expect } from "vitest";
import { progressLabel } from "../progress";

describe("progressLabel (FR 2)", () => {
  it("is Not started with no saved position", () => {
    expect(progressLabel(undefined, 1000)).toBe("Not started");
    expect(progressLabel(null, 1000)).toBe("Not started");
  });

  it.each([
    [370, 1000, "37% read"],
    [0, 1000, "1% read"],
    [3, 1000, "1% read"],
    [995, 1000, "99% read"],
  ])("wordIndex %i of %i unfinished → %s", (wordIndex, total, label) => {
    expect(progressLabel({ wordIndex, finished: false }, total)).toBe(label);
  });

  it("is Finished when finished is true", () => {
    expect(progressLabel({ wordIndex: 990, finished: true }, 1000)).toBe("Finished");
  });

  it("handles a one-word book: Not started, then Finished", () => {
    expect(progressLabel(undefined, 1)).toBe("Not started");
    expect(progressLabel({ wordIndex: 0, finished: true }, 1)).toBe("Finished");
  });

  it("never shows 100% for an unfinished book", () => {
    expect(progressLabel({ wordIndex: 999, finished: false }, 1000)).toBe("99% read");
  });
});
