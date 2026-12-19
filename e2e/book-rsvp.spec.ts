import { test, expect, type Page, type Route } from "@playwright/test";
import { seedAuth } from "./helpers/auth";
import { mockAnnotateEcho, mockUserIndex } from "./helpers/mocks";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BOOK_ID = "a".repeat(64);
const OTHER_ID = "b".repeat(64);
const UPLOAD_URL = "https://uploads.example.test/tmp/books/11111111-1111-4111-8111-111111111111.txt";
const UPLOAD_KEY = "tmp/books/11111111-1111-4111-8111-111111111111.txt";

interface Para {
  text: string;
  sceneBreakBefore?: true;
}

const wordsIn = (text: string) => text.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));

/** Builds a Book whose chapters start at the paragraph indexes given. */
function makeBook(
  paras: Para[],
  opts: { bookId?: string; title?: string; chapterStarts?: Array<[number, string]> } = {}
) {
  let first = 0;
  const paragraphs = paras.map((p, index) => {
    const wordCount = wordsIn(p.text).length;
    const out = { index, text: p.text, firstWord: first, wordCount, ...(p.sceneBreakBefore ? { sceneBreakBefore: true as const } : {}) };
    first += wordCount;
    return out;
  });
  const starts = opts.chapterStarts ?? [[0, opts.title ?? "Moby Test"]];
  const chapters = starts.map(([pi, title], index) => ({
    index,
    title,
    firstWord: paragraphs[pi]!.firstWord,
    firstParagraph: pi,
  }));
  return {
    bookId: opts.bookId ?? BOOK_ID,
    title: opts.title ?? "Moby Test",
    author: "Herman Tester",
    importedAt: "2026-12-10T10:00:00.000Z",
    scope: "shared" as const,
    totalWords: first,
    chapters,
    paragraphs,
  };
}

const MAIN_BOOK = makeBook(
  [
    { text: "Call me Ishmael. Some years ago, never mind how long precisely." },
    { text: "It is a way I have of driving off the spleen." },
    { text: "Whenever I find myself growing grim about the mouth.", sceneBreakBefore: true },
    { text: "The end of all." },
  ],
  { chapterStarts: [[0, "Opening"], [2, "CHAPTER II."]] }
);

interface Position {
  bookId: string;
  wordIndex: number;
  chapter: number;
  wpm: number;
  finished: boolean;
  updatedAt: string;
}

const position = (bookId: string, wordIndex: number, extra: Partial<Position> = {}): Position => ({
  bookId,
  wordIndex,
  chapter: 0,
  wpm: 300,
  finished: false,
  updatedAt: "2026-12-11T10:00:00.000Z",
  ...extra,
});

interface IndexEntry {
  bookId: string;
  title: string;
  author: string;
  importedAt: string;
  totalWords: number;
  hidden?: boolean;
}

const indexEntry = (b: { bookId: string; title: string; author: string; importedAt: string; totalWords: number }, hidden = false): IndexEntry => ({
  bookId: b.bookId,
  title: b.title,
  author: b.author,
  importedAt: b.importedAt,
  totalWords: b.totalWords,
  hidden,
});

interface Recorder {
  puts: Array<{ wordIndex: number; wpm: number; wordsInFlash: number }>;
  positionGets: number;
  bookGets: number;
  hides: string[];
  restores: string[];
}

interface Setup {
  index?: IndexEntry[] | null; // null → 404 (missing index)
  positions?: Position[];
  books?: Array<ReturnType<typeof makeBook>>;
  /** Saved-position reply for the reader: a position, null (none), or "fail". */
  saved?: Position | null | "fail";
  putStatus?: number;
  delayIndexMs?: number;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** Stateful mocks: hide/restore flip the shared index; PUTs are recorded. */
async function setupBooks(page: Page, setup: Setup = {}): Promise<Recorder> {
  const rec: Recorder = { puts: [], positionGets: 0, bookGets: 0, hides: [], restores: [] };
  const index = setup.index === null ? null : (setup.index ?? []).map((e) => ({ ...e }));

  await page.route("**/content/books/index.json", async (route) => {
    if (setup.delayIndexMs) await new Promise((r) => setTimeout(r, setup.delayIndexMs));
    if (index === null) return route.fulfill({ status: 404, body: "" });
    return json(route, 200, { books: index });
  });
  for (const book of setup.books ?? []) {
    await page.route(`**/content/books/${book.bookId}.json`, (route) => {
      rec.bookGets++;
      return json(route, 200, book);
    });
  }
  await page.route("**/api/books/reading", (route) => json(route, 200, { data: { positions: setup.positions ?? [] } }));
  await page.route("**/api/books/*/position", (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as Recorder["puts"][number];
      rec.puts.push(body);
      if (setup.putStatus && setup.putStatus !== 200) {
        return json(route, setup.putStatus, { error: "X", message: "x" });
      }
      return json(route, 200, {
        data: position(BOOK_ID, body.wordIndex, { wpm: body.wpm, updatedAt: new Date().toISOString() }),
      });
    }
    rec.positionGets++;
    if (setup.saved === "fail") return json(route, 500, { error: "SERVER_ERROR", message: "x" });
    return json(route, 200, { data: setup.saved ?? null });
  });
  await page.route("**/api/books/*/hide", (route) => {
    const id = route.request().url().match(/books\/([0-9a-f]{64})\/hide/)![1]!;
    rec.hides.push(id);
    const e = index?.find((b) => b.bookId === id);
    if (e) e.hidden = true;
    return json(route, 200, { data: { bookId: id, hidden: true } });
  });
  await page.route("**/api/books/*/restore", (route) => {
    const id = route.request().url().match(/books\/([0-9a-f]{64})\/restore/)![1]!;
    rec.restores.push(id);
    const e = index?.find((b) => b.bookId === id);
    if (e) e.hidden = false;
    return json(route, 200, { data: { bookId: id, hidden: false } });
  });
  return rec;
}

async function signIn(page: Page) {
  await page.goto("/login");
  await seedAuth(page);
  await mockUserIndex(page, []);
  await page.route("**/users/*/entries/*.json", (route) => route.fulfill({ status: 404, body: "" }));
}

const flashText = async (page: Page) =>
  (await page.getByTestId("flash-before").innerText()) +
  (await page.getByTestId("flash-focus").innerText()) +
  (await page.getByTestId("flash-after").innerText());

// ---------------------------------------------------------------------------
// Nav
// ---------------------------------------------------------------------------

test("the Books link sits in the desktop and mobile menus and goes to /books", async ({ page }) => {
  await signIn(page);
  await setupBooks(page, { index: [] });
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("/scripture");
  await page.getByRole("link", { name: "Books", exact: true }).click();
  await expect(page).toHaveURL(/\/books$/);

  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("button", { name: /toggle navigation menu/i }).click();
  await expect(page.getByRole("link", { name: "Books", exact: true })).toBeVisible();
});

// ---------------------------------------------------------------------------
// Shelf
// ---------------------------------------------------------------------------

test.describe("shelf", () => {
  test("shows Loading books… while the index loads", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [], delayIndexMs: 600 });
    await page.goto("/books");
    await expect(page.getByText("Loading books…")).toBeVisible();
    await expect(page.getByText("No books yet.")).toBeVisible();
  });

  test("a missing index is the empty state with an Add a book button", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: null });
    await page.goto("/books");
    await expect(
      page.getByText("No books yet. Choose a Plain Text UTF-8 (.txt) file to add your first book.")
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a book" })).toHaveCount(1);

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    await chooser;
  });

  test("when every book is hidden it says so, and does not show the empty copy", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [indexEntry(MAIN_BOOK, true)] });
    await page.goto("/books");
    await expect(page.getByText("All your books are hidden. Turn on Show hidden to see them.")).toBeVisible();
    await expect(page.getByText("No books yet.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add a book" })).toBeVisible();
  });

  test("a failed load shows Couldn't load your books. and Retry refetches", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [indexEntry(MAIN_BOOK)] });
    let fail = true;
    await page.route("**/content/books/index.json", (route) =>
      fail ? route.fulfill({ status: 500, body: "" }) : route.fallback()
    );
    await page.goto("/books");
    await expect(page.getByText("Couldn't load your books.")).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("link", { name: "Moby Test" })).toBeVisible();
  });

  test("rows show progress labels: Not started, n% read, Finished", async ({ page }) => {
    const second = { bookId: OTHER_ID, title: "Second Book", author: "A. Writer", importedAt: "2026-12-05T00:00:00.000Z", totalWords: 1000 };
    const third = { bookId: "c".repeat(64), title: "Third Book", author: "C. Writer", importedAt: "2026-12-01T00:00:00.000Z", totalWords: 1000 };
    await signIn(page);
    await setupBooks(page, {
      index: [indexEntry(MAIN_BOOK), indexEntry(second), indexEntry(third)],
      positions: [
        position(OTHER_ID, 370),
        position("c".repeat(64), 990, { finished: true }),
      ],
    });
    await page.goto("/books");
    const row = (title: string) => page.getByRole("listitem").filter({ hasText: title });
    await expect(row("Moby Test").getByTestId("progress")).toHaveText("Not started");
    await expect(row("Second Book").getByTestId("progress")).toHaveText("37% read");
    await expect(row("Third Book").getByTestId("progress")).toHaveText("Finished");
    await expect(row("Second Book")).toContainText("A. Writer");
    // Newest import first
    const titles = await page.getByRole("listitem").getByRole("link").allInnerTexts();
    expect(titles).toEqual(["Moby Test", "Second Book", "Third Book"]);
  });

  test("hide removes the row after the server confirms; Show hidden lists it; restore returns it", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { index: [indexEntry(MAIN_BOOK)] });
    await page.goto("/books");

    await page.getByLabel("Show hidden").check();
    await expect(page.getByText("No hidden books.")).toBeVisible();
    await page.getByLabel("Show hidden").uncheck();

    await page.getByRole("button", { name: "Hide from shelf" }).click();
    await expect(page.getByText("All your books are hidden. Turn on Show hidden to see them.")).toBeVisible();
    expect(rec.hides).toEqual([BOOK_ID]);

    await page.getByLabel("Show hidden").check();
    await expect(page.getByRole("link", { name: "Moby Test" })).toBeVisible();
    await page.getByRole("button", { name: "Restore to shelf" }).click();
    await expect(page.getByText("No hidden books.")).toBeVisible();
    expect(rec.restores).toEqual([BOOK_ID]);

    await page.getByLabel("Show hidden").uncheck();
    await expect(page.getByRole("link", { name: "Moby Test" })).toBeVisible();
  });

  test("a failed hide shows the error and keeps the row", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [indexEntry(MAIN_BOOK)] });
    await page.route("**/api/books/*/hide", (route) => json(route, 404, { error: "NOT_FOUND", message: "x" }));
    await page.goto("/books");
    await page.getByRole("button", { name: "Hide from shelf" }).click();
    await expect(page.getByText("Could not hide book. Try again.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Moby Test" })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

test.describe("import", () => {
  async function mockImportFlow(page: Page, importReply: (route: Route) => Promise<unknown> | unknown) {
    const calls: string[] = [];
    let uploadType = "";
    let importBody: unknown = null;
    await page.route("**/api/books/import/upload-url", (route) => {
      calls.push("upload-url");
      return json(route, 200, { data: { uploadUrl: UPLOAD_URL, key: UPLOAD_KEY } });
    });
    await page.route(UPLOAD_URL, (route) => {
      calls.push("put");
      uploadType = route.request().headers()["content-type"] ?? "";
      return route.fulfill({ status: 200, body: "" });
    });
    await page.route("**/api/books/import", async (route) => {
      calls.push("import");
      importBody = route.request().postDataJSON();
      return importReply(route);
    });
    return { calls, uploadType: () => uploadType, importBody: () => importBody };
  }

  test("happy path: Importing…, upload URL, upload, import, then the reader opens paused", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [], books: [MAIN_BOOK] });
    const flow = await mockImportFlow(page, async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      return json(route, 200, {
        data: { status: "IMPORTED", bookId: BOOK_ID, title: "Moby Test", author: "Herman Tester", totalWords: MAIN_BOOK.totalWords, chapterCount: 2 },
      });
    });
    await page.goto("/books");

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    (await chooser).setFiles({ name: "moby.txt", mimeType: "text/plain", buffer: Buffer.from("Call me Ishmael.") });

    await expect(page.getByText("Importing…")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a book" })).toBeDisabled();
    await expect(page).toHaveURL(new RegExp(`/books/${BOOK_ID}$`));
    await expect(page.getByRole("heading", { name: "Moby Test" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
    await expect.poll(() => flowAfterNav(flow)).toBe(true);
    expect(flow.calls).toEqual(["upload-url", "put", "import"]);
    expect(flow.uploadType()).toContain("text/plain");
    expect(flow.importBody()).toEqual({ key: UPLOAD_KEY, fileName: "moby.txt" });
  });

  const flowAfterNav = (flow: { calls: string[] }) => flow.calls.length === 3;

  test("a duplicate import opens the book with the matching notice", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [indexEntry(MAIN_BOOK)], books: [MAIN_BOOK], saved: position(BOOK_ID, 3) });
    await mockImportFlow(page, (route) =>
      json(route, 200, {
        data: { status: "DUPLICATE", bookId: BOOK_ID, title: "Moby Test", author: "Herman Tester", restored: true, hasSavedPosition: true },
      })
    );
    await page.goto("/books");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    (await chooser).setFiles({ name: "moby.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.getByText("Restored to your shelf. Opened where you left off.")).toBeVisible();
  });

  test("a file over 5 MiB is rejected in the browser with nothing sent", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [] });
    const flow = await mockImportFlow(page, (route) => json(route, 500, {}));
    await page.goto("/books");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    (await chooser).setFiles({ name: "big.txt", mimeType: "text/plain", buffer: Buffer.alloc(5_242_881, "a") });
    await expect(page.getByText("That file is larger than 5 MiB. Choose a smaller plain-text book.")).toBeVisible();
    expect(flow.calls).toEqual([]);
    await expect(page.getByRole("button", { name: "Add a book" })).toBeEnabled();
  });

  const failures: Array<[string, number, string | undefined, string]> = [
    ["not UTF-8", 422, "NOT_UTF8_TEXT", "That file is not valid UTF-8 text. Save the book as Plain Text UTF-8 and try again."],
    ["no words", 422, "NO_WORDS", "That file has no readable words after the license text was removed."],
    ["temp file missing", 422, "VALIDATION_ERROR", "The uploaded file was not found. Choose the file again."],
    ["server failure", 500, "IMPORT_FAILED", "Couldn't add the book. Try importing the same file again."],
    ["write conflict", 409, "WRITE_CONFLICT", "Could not update the book shelf. Please try again."],
  ];
  for (const [name, status, code, message] of failures) {
    test(`import step failure (${name}) shows its strip and the shelf stays usable`, async ({ page }) => {
      await signIn(page);
      await setupBooks(page, { index: [indexEntry(MAIN_BOOK)] });
      await mockImportFlow(page, (route) => json(route, status, { error: code, message: "server text" }));
      await page.goto("/books");
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Add a book" }).click();
      (await chooser).setFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
      await expect(page.getByText(message, { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Moby Test" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Add a book" })).toBeEnabled();
    });
  }

  test("a failed upload shows the connection message", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [] });
    await page.route("**/api/books/import/upload-url", (route) => route.abort());
    await page.goto("/books");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    (await chooser).setFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.getByText("Couldn't upload the file. Check your connection and try again.")).toBeVisible();
  });

  test("a 401 sends the Reader to login with a return to /books, then the shelf explains", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [] });
    await page.route("**/api/books/import/upload-url", (route) => json(route, 401, { error: "UNAUTHORIZED", message: "x" }));
    await page.goto("/books");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a book" }).click();
    (await chooser).setFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page).toHaveURL(/\/login\?.*return=%2Fbooks/);

    await page.goto("/login");
    await seedAuth(page);
    await page.goto("/books");
    await expect(page.getByText("Your session expired before the book was added. Choose the file again.")).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

test.describe("reader", () => {
  test("opens paused on word 0 at 300 wpm, 1 word, with no position save and one request each", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);

    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
    expect(await flashText(page)).toBe("Call");
    await expect(page.getByTestId("wpm")).toHaveText("300 wpm");
    await expect(page.getByLabel("Words at a time")).toHaveValue("1");
    await expect(page.getByTestId("progress-label")).toHaveText("Not started");
    await expect(page.getByTestId("chapter-title")).toHaveText("Opening");

    await page.waitForTimeout(900); // playback must not start on its own
    expect(await flashText(page)).toBe("Call");
    expect(rec.puts).toEqual([]);
    expect(rec.bookGets).toBe(1);
    expect(rec.positionGets).toBe(1);

    // Pause view: the current word is marked by more than color, and the add-note control is visible.
    const mark = page.locator('mark[aria-current="true"]');
    await expect(mark).toHaveText("Call");
    expect(await mark.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("700");
    await expect(page.getByRole("button", { name: "Add note" })).toBeVisible();
  });

  test("the first action (Next word) issues a save with wordIndex, wpm and wordsInFlash", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Next word" }).click();
    expect(await flashText(page)).toBe("me");
    await expect.poll(() => rec.puts.length).toBe(1);
    expect(rec.puts[0]).toEqual({ wordIndex: 1, wpm: 300, wordsInFlash: 1 });
    await expect(page.getByTestId("progress-label")).toHaveText(`${Math.floor(100 / MAIN_BOOK.totalWords)}% read`);
  });

  test("Faster and Slower step by 50 and stop at 1000 and 100", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 0, { wpm: 950 }) });
    await page.goto(`/books/${BOOK_ID}`);
    await expect(page.getByTestId("wpm")).toHaveText("950 wpm");
    await page.getByRole("button", { name: "Faster" }).click();
    await expect(page.getByTestId("wpm")).toHaveText("1000 wpm");
    await expect(page.getByRole("button", { name: "Faster" })).toBeDisabled();

    for (let i = 0; i < 18; i++) await page.getByRole("button", { name: "Slower" }).click();
    await expect(page.getByTestId("wpm")).toHaveText("100 wpm");
    await expect(page.getByRole("button", { name: "Slower" })).toBeDisabled();
    await page.getByRole("button", { name: "Faster" }).click();
    await expect(page.getByTestId("wpm")).toHaveText("150 wpm");
  });

  test("words at a time: 1–4 offered; 3 flashes three words and Next word still moves by 1", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);
    const select = page.getByLabel("Words at a time");
    await expect(select).toBeVisible();
    expect(await page.locator("select option").evaluateAll((os) => os.map((o) => o.textContent))).toEqual(["1", "2", "3", "4"]);
    await select.selectOption("3");
    expect(await flashText(page)).toBe("Call me Ishmael.");
    await page.getByRole("button", { name: "Next word" }).click();
    expect(await flashText(page)).toBe("me Ishmael. Some");

    await page.reload();
    await expect(page.getByLabel("Words at a time")).toHaveValue("3"); // remembered on this device
  });

  test("Play advances, Pause stops on the current word and saves, and the flash is not a live region", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 0, { wpm: 1000 }) });
    await page.goto(`/books/${BOOK_ID}`);
    expect(
      await page.getByTestId("flash").evaluate((el) => el.closest("[aria-live], [role=status], [role=alert], [role=log]") === null)
    ).toBe(true);

    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Next word" })).toBeDisabled();
    await expect(page.getByTestId("pause-paragraph")).toHaveCount(0); // no paragraph text while playing
    expect(rec.puts.length).toBeGreaterThanOrEqual(1); // a save when Play is pressed
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Pause" }).click();
    const paused = await flashText(page);
    expect(paused).not.toBe("Call");
    await page.waitForTimeout(300);
    expect(await flashText(page)).toBe(paused);
    await expect(page.getByTestId("pause-paragraph")).toBeVisible();
  });

  test("the focus letter stays on one x-axis for words of different lengths and at 2–4 words", async ({ page }) => {
    const book = makeBook([
      { text: "a word house wonderful! extraordinarily big dog cat bird fish tree sun moon star sky one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty" },
    ]);
    await signIn(page);
    await setupBooks(page, { books: [book], saved: null });
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto(`/books/${BOOK_ID}`);

    const centers: number[] = [];
    for (let i = 0; i < 5; i++) {
      const box = (await page.getByTestId("flash-focus").boundingBox())!;
      centers.push(box.x + box.width / 2);
      await page.getByRole("button", { name: "Next word" }).click();
    }
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);

    for (const n of ["2", "3", "4"]) {
      await page.getByLabel("Words at a time").selectOption(n);
      const xs: number[] = [];
      for (let i = 0; i < 4; i++) {
        const box = (await page.getByTestId("flash-focus").boundingBox())!;
        xs.push(box.x + box.width / 2);
        await page.getByRole("button", { name: "Next word" }).click();
      }
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(1);
    }

    // Focus letter is heavier than its neighbours.
    const weights = await page.evaluate(() => ({
      focus: getComputedStyle(document.querySelector('[data-testid="flash-focus"]')!).fontWeight,
      after: getComputedStyle(document.querySelector('[data-testid="flash-after"]')!).fontWeight,
    }));
    expect(Number(weights.focus)).toBeGreaterThan(Number(weights.after));
  });

  test("a 60-character word is fully visible and the page does not scroll sideways", async ({ page }) => {
    const long = "pneumonoultramicroscopicsilicovolcanoconiosisantidisestablish";
    const book = makeBook([{ text: `${long} short` }]);
    await signIn(page);
    await setupBooks(page, { books: [book], saved: null });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/books/${BOOK_ID}`);
    expect(await flashText(page)).toBe(long);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    const flash = (await page.getByTestId("flash").boundingBox())!;
    const before = (await page.getByTestId("flash-before").boundingBox())!;
    const after = (await page.getByTestId("flash-after").boundingBox())!;
    expect(before.x).toBeGreaterThanOrEqual(flash.x - 1);
    expect(after.x + after.width).toBeLessThanOrEqual(flash.x + flash.width + 1);
  });

  test("Chapters lists every chapter, marks the current one, and jumping moves to its first word", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Chapters" }).click();
    await expect(page.getByRole("button", { name: /Opening/ })).toHaveAttribute("aria-current", "true");
    await page.getByRole("button", { name: "CHAPTER II." }).click();
    expect(await flashText(page)).toBe("Whenever");
    await expect(page.getByTestId("chapter-title")).toHaveText("CHAPTER II.");
    await expect(page.getByRole("button", { name: "Pause" })).toHaveCount(0); // play state unchanged
    await expect.poll(() => rec.puts.length).toBe(1);
    expect(rec.puts[0]!.wordIndex).toBe(MAIN_BOOK.chapters[1]!.firstWord);
  });

  test("Back one sentence goes to the sentence start, then the previous one, and stays at word 0", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 4) }); // "years"
    await page.goto(`/books/${BOOK_ID}`);
    expect(await flashText(page)).toBe("years");
    const back = page.getByRole("button", { name: "Back one sentence" });
    await back.click();
    expect(await flashText(page)).toBe("Some");
    await back.click();
    expect(await flashText(page)).toBe("Call");
    await back.click();
    expect(await flashText(page)).toBe("Call");
  });

  test("Space and the arrow keys work from the page body but not from a button", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("heading", { name: "Moby Test" }).click();
    await page.keyboard.press("ArrowRight");
    expect(await flashText(page)).toBe("me");
    await page.keyboard.press("ArrowLeft");
    expect(await flashText(page)).toBe("Call");

    await page.getByRole("button", { name: "Slower" }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await flashText(page)).toBe("Call");

    await page.getByRole("heading", { name: "Moby Test" }).click();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  });

  test("playback pauses when the page becomes hidden", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  });

  test("playing to the last word stops with the end message, and Play starts again at word 0", async ({ page }) => {
    const book = makeBook([{ text: "One two three." }]);
    await signIn(page);
    await setupBooks(page, { books: [book], saved: position(BOOK_ID, 0, { wpm: 1000 }) });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.getByText("End of book. You finished Moby Test.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
    await expect(page.getByTestId("progress-label")).toHaveText("Finished");
    await page.getByRole("button", { name: "Play" }).click();
    await expect(page.getByText("End of book.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  });

  // States --------------------------------------------------------------

  test("a missing book shows Book not found. with Back to Books", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [], saved: null });
    await page.route(`**/content/books/${BOOK_ID}.json`, (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(`/books/${BOOK_ID}`);
    await expect(page.getByText("Book not found.")).toBeVisible();
    await page.getByRole("link", { name: "Back to Books" }).click();
    await expect(page).toHaveURL(/\/books$/);
  });

  test("a failed book request shows Retry", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { saved: null });
    let fail = true;
    await page.route(`**/content/books/${BOOK_ID}.json`, (route) =>
      fail ? route.fulfill({ status: 500, body: "" }) : json(route, 200, MAIN_BOOK)
    );
    await page.goto(`/books/${BOOK_ID}`);
    await expect(page.getByText("Couldn't load this book.")).toBeVisible();
    fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  });

  test("a failed saved-position request shows no reader, saves nothing, and Retry opens it", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: "fail" });
    await page.goto(`/books/${BOOK_ID}`);
    await expect(page.getByText("Couldn't load your saved place.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Books" })).toBeVisible();
    await expect(page.getByTestId("flash")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Play" })).toHaveCount(0);
    expect(rec.puts).toEqual([]);

    await page.route("**/api/books/*/position", (route) => json(route, 200, { data: position(BOOK_ID, 2, { wpm: 400 }) }));
    await page.getByRole("button", { name: "Retry" }).click();
    expect(await flashText(page)).toBe("Ishmael.");
    await expect(page.getByTestId("wpm")).toHaveText("400 wpm");
  });

  // Saving ----------------------------------------------------------------

  test("a failed save shows the device message without stopping playback; a later success clears it", async ({ page }) => {
    await signIn(page);
    let ok = false;
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: null });
    await page.route("**/api/books/*/position", (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      if (!ok) return json(route, 500, { error: "SERVER_ERROR", message: "x" });
      return json(route, 200, { data: position(BOOK_ID, 2, { updatedAt: new Date().toISOString() }) });
    });
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Next word" }).click();
    await expect(page.getByText("Couldn't save your place. It's kept on this device.")).toBeVisible();
    ok = true;
    await page.waitForTimeout(1100);
    await page.getByRole("button", { name: "Next word" }).click();
    await expect(page.getByText("Couldn't save your place.")).toHaveCount(0);
    expect(rec.puts.length).toBe(0); // all PUTs were served by the overriding route
  });

  test("a save that returns 404 shows the notice on the shelf", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { index: [], books: [MAIN_BOOK], saved: null });
    await page.route("**/api/books/*/position", (route) =>
      route.request().method() === "PUT" ? json(route, 404, { error: "NOT_FOUND", message: "Book not found" }) : route.fallback()
    );
    await page.goto(`/books/${BOOK_ID}`);
    await page.getByRole("button", { name: "Next word" }).click();
    await expect(page).toHaveURL(/\/books$/);
    await expect(page.getByText("This book is no longer on the shelf.")).toBeVisible();
  });

  test("an unsynced device copy built on the current saved position is reopened and re-saved", async ({ page }) => {
    await signIn(page);
    const saved = position(BOOK_ID, 2);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved });
    await page.evaluate(
      ([id, updatedAt]) =>
        localStorage.setItem(
          `bookReading:00000000-0000-0000-0000-000000000001:${id}`,
          JSON.stringify({ wordIndex: 6, wpm: 400, synced: false, basedOn: updatedAt })
        ),
      [BOOK_ID, saved.updatedAt]
    );
    await page.goto(`/books/${BOOK_ID}`);
    expect(await flashText(page)).toBe("never");
    await expect(page.getByTestId("wpm")).toHaveText("400 wpm");
    await expect.poll(() => rec.puts.length).toBe(1);
    expect(rec.puts[0]).toEqual({ wordIndex: 6, wpm: 400, wordsInFlash: 1 });
  });

  test("an older device copy never overwrites a newer saved position", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 2) });
    await page.evaluate(
      (id) =>
        localStorage.setItem(
          `bookReading:00000000-0000-0000-0000-000000000001:${id}`,
          JSON.stringify({ wordIndex: 6, wpm: 400, synced: false, basedOn: "2026-01-01T00:00:00.000Z" })
        ),
      BOOK_ID
    );
    await page.goto(`/books/${BOOK_ID}`);
    expect(await flashText(page)).toBe("Ishmael.");
    await expect(page.getByText("Opened from this device")).toHaveCount(0);
    expect(rec.puts).toEqual([]);
  });

  // ?paragraph= and notes ------------------------------------------------

  test("?paragraph= opens paused on that paragraph and saves only once Play is pressed", async ({ page }) => {
    await signIn(page);
    const rec = await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 0, { wpm: 500 }) });
    await page.goto(`/books/${BOOK_ID}?paragraph=1`);
    expect(await flashText(page)).toBe("It");
    await expect(page.getByTestId("pause-paragraph")).toContainText("It is a way I have of driving off the spleen.");
    await expect(page.getByTestId("wpm")).toHaveText("500 wpm");

    await page.getByRole("button", { name: "Next word" }).click();
    await page.getByRole("button", { name: "Back one sentence" }).click();
    await page.getByRole("button", { name: "Chapters" }).click();
    await page.getByRole("button", { name: "CHAPTER II." }).click();
    await page.waitForTimeout(300);
    expect(rec.puts).toEqual([]);

    await page.getByRole("button", { name: "Play" }).click();
    await expect.poll(() => rec.puts.length).toBeGreaterThanOrEqual(1);
  });

  test("an out-of-range or non-integer ?paragraph= is ignored", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 2) });
    await page.goto(`/books/${BOOK_ID}?paragraph=99`);
    expect(await flashText(page)).toBe("Ishmael.");
    await page.goto(`/books/${BOOK_ID}?paragraph=abc`);
    expect(await flashText(page)).toBe("Ishmael.");
  });

  test("adding a note posts contentType book with the paragraph index and shows it inline", async ({ page }) => {
    await signIn(page);
    await setupBooks(page, { books: [MAIN_BOOK], saved: position(BOOK_ID, 0) });
    await mockAnnotateEcho(page);
    let posted: Record<string, unknown> | null = null;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/entries/annotate")) posted = req.postDataJSON() as Record<string, unknown>;
    });
    await page.goto(`/books/${BOOK_ID}?paragraph=1`);

    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Save or cancel your note to keep reading.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toBeDisabled();
    await page.getByPlaceholder("Write your note…").fill("A thought about the spleen.");
    await page.getByRole("button", { name: "Save Note" }).click();

    await expect(page.getByText("A thought about the spleen.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(posted).toMatchObject({
      contentType: "book",
      contentRef: `content/books/${BOOK_ID}.json`,
      contentTitle: "Moby Test",
      blockId: 1,
      projectId: "personal",
      text: "A thought about the spleen.",
    });
  });
});
