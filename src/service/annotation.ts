import { appendAnnotation, buildEntryId } from "../repository/annotation";
import { InvalidNoteError, WriteConflictError } from "../repository/errors";
import { ValidationError } from "./errors";
import { bookNoteFieldErrors, type AnnotateRequest, type AnnotateResponse } from "../types";

/**
 * Validate and save an annotation for the authenticated user.
 *
 * Security contract:
 * - `userId` is always sourced from the JWT `sub` claim (passed in, never from request body)
 * - `contentRef` must start with `content/` — user-scoped paths are rejected
 * - a book note's `contentRef` must be `content/books/<bookId>.json` (64 lowercase hex)
 *   and its `blockId` is the 0-based paragraph index
 * - Annotation text is never logged
 *
 * @param userId  From JWT sub
 * @param req     Validated request body
 * @returns       AnnotateResponse with the saved annotation and updated noteCount
 */
export async function annotate(userId: string, req: AnnotateRequest): Promise<AnnotateResponse> {
  // Validate contentRef prefix
  if (!req.contentRef.startsWith("content/")) {
    throw new ValidationError({
      contentRef: "contentRef must reference shared content (must start with 'content/')",
    });
  }

  const bookErrors = bookNoteFieldErrors(req.contentType, req.contentRef, req.blockId);
  if (Object.keys(bookErrors).length > 0) {
    throw new ValidationError(bookErrors);
  }

  const entryId = buildEntryId(req.date, req.contentRef);
  const createdAt = new Date().toISOString();

  const annotation = {
    blockId: req.blockId,
    text: req.text,
    createdAt,
  };

  try {
    const { entry } = await appendAnnotation(userId, entryId, annotation, {
      contentRef: req.contentRef,
      contentTitle: req.contentTitle,
      contentType: req.contentType,
      projectId: req.projectId,
      date: req.date,
    });

    return {
      entryId,
      annotation,
      noteCount: entry.annotations.length,
    };
  } catch (err) {
    if (err instanceof InvalidNoteError) {
      throw new ValidationError(err.fields);
    }
    if (err instanceof WriteConflictError) {
      throw err; // handler maps to 409
    }
    throw err;
  }
}
