import type { ParseResult } from "@babel/parser";
import type { Marker } from "./index.js";
import { lineOf } from "./syntax.js";

const markerPrefix = "testdiff-allow:";

/** The allow markers of the file, in source order. */
export function readMarkers(source: string, file: ParseResult): readonly Marker[] {
  return (file.comments ?? []).flatMap((comment) => {
    const text = comment.value.trim();
    // Block comments are never markers, so `{/* */}` in JSX cannot allow anything.
    if (comment.type !== "CommentLine" || !text.startsWith(markerPrefix)) {
      return [];
    }
    const reason = text.slice(markerPrefix.length).trim();
    const start = comment.start ?? 0;
    const beforeOnLine = source.slice(start - (comment.loc?.start.column ?? 0), start);
    return [
      {
        line: lineOf(comment),
        text,
        reason: reason === "" ? undefined : reason,
        ownLine: beforeOnLine.trim() === "",
      },
    ];
  });
}
