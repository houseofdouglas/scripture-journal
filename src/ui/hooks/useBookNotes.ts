import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api-client";
import { buildEntryId } from "../lib/entry-id";
import { useAuth } from "../lib/auth-context";
import { useProject } from "../lib/project-context";
import { bookContentRef, fetchTodaysBookNotes, postBookNote, type BookNote } from "../lib/book-notes";

interface EditorState {
  blockId: number | null;
  text: string;
  status: "idle" | "saving" | "error";
  errorMessage: string | null;
}

const CLOSED: EditorState = { blockId: null, text: "", status: "idle", errorMessage: null };

function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Inline note editor for a book's paused paragraph. Mirrors useAnnotationEditor
 * (same error copy, same pending-note handling for an expired session) but
 * posts `contentType: "book"` through the local book-notes client.
 */
export function useBookNotes(bookId: string, title: string) {
  const { user } = useAuth();
  const userId = user?.userId;
  const { activeProjectId } = useProject();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<EditorState>(CLOSED);
  const [notes, setNotes] = useState<BookNote[]>([]);
  const contentRef = bookContentRef(bookId);

  useEffect(() => {
    setNotes([]);
    setEditor(CLOSED);
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      const entryId = await buildEntryId(localDate(), contentRef);
      const found = await fetchTodaysBookNotes(userId, entryId);
      if (!cancelled) setNotes(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, contentRef]);

  const openEditor = useCallback((blockId: number) => {
    setEditor((prev) => (prev.blockId !== null ? prev : { ...CLOSED, blockId }));
  }, []);
  const closeEditor = useCallback(() => setEditor(CLOSED), []);
  const setText = useCallback((text: string) => setEditor((prev) => ({ ...prev, text })), []);

  const save = useCallback(async () => {
    const { blockId, text } = editor;
    if (blockId === null || !text.trim()) return;
    setEditor((prev) => ({ ...prev, status: "saving", errorMessage: null }));
    sessionStorage.setItem("pendingNote", text); // survives a 401 redirect
    try {
      const result = await postBookNote({
        date: localDate(),
        contentRef,
        contentTitle: title,
        contentType: "book",
        projectId: activeProjectId,
        blockId,
        text,
      });
      sessionStorage.removeItem("pendingNote");
      setNotes((prev) => [
        ...prev,
        { blockId: result.annotation.blockId, text: result.annotation.text, createdAt: result.annotation.createdAt },
      ]);
      setEditor(CLOSED);
      void queryClient.invalidateQueries({ queryKey: ["userIndex"] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return; // redirect in progress
      const errorMessage =
        err instanceof ApiError && err.status === 409
          ? "Could not save your note (write conflict). Please try again."
          : "Could not save your note. Your text is preserved.";
      setEditor((prev) => ({ ...prev, status: "error", errorMessage }));
    }
  }, [editor, contentRef, title, activeProjectId, queryClient]);

  return {
    openBlockId: editor.blockId,
    editorText: editor.text,
    isSaving: editor.status === "saving",
    errorMessage: editor.errorMessage,
    notes,
    openEditor,
    closeEditor,
    setText,
    save,
  };
}
