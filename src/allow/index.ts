import type { AllowedFinding, AllowMissingReason, RuleFinding } from "../rules/index.js";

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

export type AllowFileResult = {
  /** The findings that no entry allowed, in the order given. */
  readonly findings: readonly RuleFinding[];
  /** The allowed findings, in the order given, each with its entry's reason and line. */
  readonly allowed: readonly AllowedFinding[];
  /** One per new entry without a reason, in file order. */
  readonly missingReasons: readonly AllowMissingReason[];
};

const ALLOW_FILE_PATH = ".testdiff-allow";

type EntryWithReason = AllowEntry & { readonly reason: string };

/**
 * `base` and `head` are the text of `.testdiff-allow` at the merge-base and at HEAD; undefined
 * means the file does not exist and counts as empty.
 */
export function applyAllowFile(
  findings: readonly RuleFinding[],
  base: string | undefined,
  head: string | undefined,
): AllowFileResult {
  const baseTexts = new Set(parseAllowFile(base ?? "").map((entry) => entry.text));
  // An entry whose text was already in the base file is old and counts for nothing.
  const newEntries = parseAllowFile(head ?? "").filter((entry) => !baseTexts.has(entry.text));
  const entryOfFinding = assignEntries(findings, newEntries.filter(hasReason));
  return {
    findings: findings.filter((_, index) => !entryOfFinding.has(index)),
    allowed: findings.flatMap((finding, index): readonly AllowedFinding[] => {
      const entry = entryOfFinding.get(index);
      return entry
        ? [{ finding, reason: entry.reason, source: { type: "allow-file", line: entry.line } }]
        : [];
    }),
    missingReasons: newEntries
      .filter((entry) => !hasReason(entry))
      .map((entry) => ({
        kind: "allow-missing-reason",
        path: ALLOW_FILE_PATH,
        line: entry.line,
        source: "allow-file",
      })),
  };
}

const hasReason = (entry: AllowEntry): entry is EntryWithReason => entry.reason !== undefined;

/** Each entry, in file order, takes the first finding it covers that no earlier entry took. */
function assignEntries(
  findings: readonly RuleFinding[],
  entries: readonly EntryWithReason[],
): ReadonlyMap<number, EntryWithReason> {
  const entryOfFinding = new Map<number, EntryWithReason>();
  for (const entry of entries) {
    const index = findings.findIndex(
      (finding, position) => !entryOfFinding.has(position) && covers(entry, finding),
    );
    if (index !== -1) {
      entryOfFinding.set(index, entry);
    }
  }
  return entryOfFinding;
}

function covers(entry: AllowEntry, finding: RuleFinding): boolean {
  if (entry.testName === undefined) {
    return finding.kind === "file-deleted" && finding.path === entry.path;
  }
  return (
    finding.kind === "test-deleted" &&
    finding.path === entry.path &&
    finding.testName === entry.testName
  );
}
