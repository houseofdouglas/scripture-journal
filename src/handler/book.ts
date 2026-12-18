import type { Hono, Context } from "hono";
import type { ZodError } from "zod";
import type { AppEnv } from "./app";
import {
  BookIdSchema,
  ImportBookRequestSchema,
  SavePositionRequestSchema,
} from "../types/book";
import { importBook, BookImportError, IMPORT_FAILED_MESSAGE } from "../service/book-import";
import { getPosition, listPositions, savePosition, setHidden } from "../service/book";
import { createBookUploadUrl } from "../repository/book-tmp-upload";
import { ValidationError } from "../service/errors";
import { WriteConflictError } from "../repository/errors";
import { log } from "../lib/log";

const SHELF_CONFLICT_MESSAGE = "Could not update the book shelf. Please try again.";

export function registerBookRoutes(app: Hono<AppEnv>): void {
  // ── POST /books/import/upload-url ───────────────────────────────────────────
  app.post("/books/import/upload-url", async (c) => {
    const result = await createBookUploadUrl();
    return c.json({ data: result }, 200);
  });

  // ── POST /books/import ──────────────────────────────────────────────────────
  app.post("/books/import", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "VALIDATION_ERROR", message: "Request body must be valid JSON" }, 422);
    }

    const parsed = ImportBookRequestSchema.safeParse(body);
    if (!parsed.success) {
      // Invalid request: the temporary object (if the key is ours) is left to the
      // tmp/ lifecycle rule — a malformed key is never deleted.
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Invalid request body",
          fields: formatZodErrors(parsed.error),
        },
        422
      );
    }

    const { sub: userId } = c.get("jwtPayload");

    try {
      const data = await importBook(userId, parsed.data);
      return c.json({ data }, 200);
    } catch (err) {
      if (err instanceof BookImportError) {
        if (err.code === "IMPORT_FAILED") {
          return c.json({ error: "IMPORT_FAILED", message: err.message }, 500);
        }
        return c.json({ error: err.code, message: err.message }, 422);
      }
      if (err instanceof ValidationError) {
        const firstField = Object.keys(err.fields)[0]!;
        return c.json(
          { error: "VALIDATION_ERROR", message: err.fields[firstField]!, fields: err.fields },
          422
        );
      }
      if (err instanceof WriteConflictError) {
        return c.json({ error: "WRITE_CONFLICT", message: SHELF_CONFLICT_MESSAGE }, 409);
      }
      // Never log err.message: a parse failure could echo file content.
      log.error("book import failed", { error: err instanceof Error ? err.name : "unknown" });
      return c.json({ error: "IMPORT_FAILED", message: IMPORT_FAILED_MESSAGE }, 500);
    }
  });

  // ── GET /books/reading ──────────────────────────────────────────────────────
  app.get("/books/reading", async (c) => {
    const { sub: userId } = c.get("jwtPayload");
    const positions = await listPositions(userId);
    c.header("Cache-Control", "no-store");
    return c.json({ data: { positions } }, 200);
  });

  // ── GET /books/:bookId/position ─────────────────────────────────────────────
  app.get("/books/:bookId/position", async (c) => {
    const bookId = validBookId(c.req.param("bookId"));
    if (!bookId.ok) return bookId.response(c);
    const { sub: userId } = c.get("jwtPayload");
    const position = await getPosition(userId, bookId.value);
    c.header("Cache-Control", "no-store");
    return c.json({ data: position }, 200);
  });

  // ── PUT /books/:bookId/position ─────────────────────────────────────────────
  app.put("/books/:bookId/position", async (c) => {
    const bookId = validBookId(c.req.param("bookId"));
    if (!bookId.ok) return bookId.response(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "VALIDATION_ERROR", message: "Request body must be valid JSON" }, 422);
    }
    const parsed = SavePositionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Invalid request body",
          fields: formatZodErrors(parsed.error),
        },
        422
      );
    }

    const { sub: userId } = c.get("jwtPayload");
    try {
      const position = await savePosition(userId, bookId.value, parsed.data);
      if (!position) return c.json({ error: "NOT_FOUND", message: "Book not found" }, 404);
      c.header("Cache-Control", "no-store");
      return c.json({ data: position }, 200);
    } catch (err) {
      if (err instanceof ValidationError) {
        return c.json(
          { error: "VALIDATION_ERROR", message: "Invalid request body", fields: err.fields },
          422
        );
      }
      throw err;
    }
  });

  // ── POST /books/:bookId/hide and /restore ───────────────────────────────────
  for (const [action, hidden] of [["hide", true], ["restore", false]] as const) {
    app.post(`/books/:bookId/${action}`, async (c) => {
      const bookId = validBookId(c.req.param("bookId"));
      if (!bookId.ok) return bookId.response(c);
      try {
        const result = await setHidden(bookId.value, hidden);
        if (!result) return c.json({ error: "NOT_FOUND", message: "Book not found in index" }, 404);
        return c.json({ data: result }, 200);
      } catch (err) {
        if (err instanceof WriteConflictError) {
          return c.json({ error: "WRITE_CONFLICT", message: SHELF_CONFLICT_MESSAGE }, 409);
        }
        throw err;
      }
    });
  }
}

type BookIdResult =
  | { ok: true; value: string }
  | { ok: false; response: (c: Context<AppEnv>) => Response };

function validBookId(raw: string | undefined): BookIdResult {
  const parsed = BookIdSchema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    response: (c) =>
      c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Invalid book id",
          fields: { bookId: "Must be 64 lowercase hex characters" },
        },
        422
      ),
  };
}

function formatZodErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.errors) {
    const key = issue.path.join(".") || "_root";
    fields[key] = issue.message;
  }
  return fields;
}
