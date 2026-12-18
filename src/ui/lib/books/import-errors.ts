import { ApiError } from "../api-client";
import { COPY } from "./copy";

/** The strip copy for any error thrown while importing, per FR 7–13. */
export function importErrorMessage(err: unknown, step: "upload" | "import"): string {
  if (!(err instanceof ApiError)) return COPY.uploadFailed; // network failure
  if (step === "upload") return COPY.uploadFailed;

  const code = (err.body as { error?: string } | null)?.error;
  switch (code) {
    case "FILE_TOO_LARGE":
      return COPY.tooLarge;
    case "NOT_UTF8_TEXT":
      return COPY.notUtf8;
    case "NO_WORDS":
      return COPY.noWords;
    case "VALIDATION_ERROR":
      return COPY.fileNotFound;
    case "WRITE_CONFLICT":
      return COPY.writeConflict;
    default:
      return COPY.addFailed;
  }
}
