export type AllowEntry = {
  /** 1-based line number in the allow file; ignored lines are counted too. */
  readonly line: number;
  /** The normalised line: no byte order mark, no trailing whitespace. */
  readonly text: string;
  /** The text before the first space. */
  readonly path: string;
  /** The text inside `[` and `]` right after the path, if any. */
  readonly testName: string | undefined;
  /** The rest of the line, trimmed; undefined when it is empty. */
  readonly reason: string | undefined;
};

const BYTE_ORDER_MARK = "\uFEFF";

export function parseAllowFile(content: string): readonly AllowEntry[] {
  const withoutMark = content.startsWith(BYTE_ORDER_MARK)
    ? content.slice(BYTE_ORDER_MARK.length)
    : content;
  return withoutMark.split("\n").flatMap((rawLine, index) => {
    // trimEnd also removes the "\r" of a CRLF line ending.
    const text = rawLine.trimEnd();
    return text === "" ? [] : [parseEntry(text, index + 1)];
  });
}

function parseEntry(text: string, line: number): AllowEntry {
  const pathEnd = text.indexOf(" ");
  if (pathEnd === -1) {
    return { line, text, path: text, testName: undefined, reason: undefined };
  }
  const path = text.slice(0, pathEnd);
  const rest = text.slice(pathEnd + 1);
  const nameEnd = rest.startsWith("[") ? findNameEnd(rest) : -1;
  const testName = nameEnd === -1 ? undefined : rest.slice(1, nameEnd);
  const reason = (nameEnd === -1 ? rest : rest.slice(nameEnd + 1)).trim();
  return { line, text, path, testName, reason: reason === "" ? undefined : reason };
}

/** Index of the first `]` that is followed by a space or the end of the line, or -1. */
function findNameEnd(rest: string): number {
  if (rest.endsWith("]")) {
    const beforeSpace = rest.indexOf("] ");
    return beforeSpace === -1 ? rest.length - 1 : beforeSpace;
  }
  return rest.indexOf("] ");
}
