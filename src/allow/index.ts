import type { ParsedPair } from "../match/index.js";
import type {
  AllowedFinding,
  AllowMissingReason,
  ExpectCountDecreased,
  Finding,
  LiteralChanged,
  RuleFinding,
  TestDisabled,
} from "../rules/index.js";
import type { RepoPath } from "../shared/types.js";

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

/** The allow file, at the repo root. */
export const ALLOW_FILE_PATH = ".testdiff-allow" as RepoPath;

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

// The parse types are reached through ParsedPair: allow imports only from rules and match.
type HeadFile = Extract<ParsedPair, { readonly state: "added" }>["head"];
type Marker = HeadFile["markers"][number];
type TestNode = HeadFile["nodes"][number];
type TestCase = Extract<TestNode, { readonly type: "test" }>;

type MarkerWithReason = Marker & { readonly reason: string };

type MarkedFile = {
  readonly path: string;
  /** The new markers with a reason. */
  readonly markers: readonly MarkerWithReason[];
  /** The new markers without a reason. */
  readonly withoutReason: readonly Marker[];
  readonly tests: readonly TestCase[];
};

type MarkerMatch = { readonly path: string; readonly marker: MarkerWithReason };

type MarkerFinding = TestDisabled | ExpectCountDecreased | LiteralChanged;

/**
 * Allows the findings that a new `testdiff-allow:` marker with a reason covers in the head file of
 * their path, and reports every new marker without a reason.
 */
export function applyMarkers(
  findings: readonly RuleFinding[],
  files: readonly ParsedPair[],
): AllowFileResult {
  const markedFiles = files.flatMap((pair) => (pair.state === "deleted" ? [] : [markFile(pair)]));
  const matches = findings.map((finding) => findMarker(finding, markedFiles));
  return {
    findings: findings.filter((_, index) => matches[index] === undefined),
    allowed: findings.flatMap((finding, index): readonly AllowedFinding[] => {
      const match = matches[index];
      return match ? [asAllowed(finding, match)] : [];
    }),
    missingReasons: markedFiles.flatMap((file) =>
      file.withoutReason.map(
        (marker): AllowMissingReason => ({
          kind: "allow-missing-reason",
          path: file.path,
          line: marker.line,
          source: "marker",
        }),
      ),
    ),
  };
}

type PairWithHead = Exclude<ParsedPair, { readonly state: "deleted" }>;

function markFile(pair: PairWithHead): MarkedFile {
  const markers = newMarkers(pair);
  return {
    path: pair.head.path,
    markers: markers.filter(markerHasReason),
    withoutReason: markers.filter((marker) => !markerHasReason(marker)),
    tests: collectTests(pair.head.nodes),
  };
}

/** A marker whose text was already anywhere in the base file is old and counts for nothing. */
function newMarkers(pair: PairWithHead): readonly Marker[] {
  if (pair.state === "added") {
    return pair.head.markers;
  }
  const baseTexts = new Set(pair.base.markers.map((marker) => marker.text));
  return pair.head.markers.filter((marker) => !baseTexts.has(marker.text));
}

const markerHasReason = (marker: Marker): marker is MarkerWithReason => marker.reason !== undefined;

/** A describe has no span of its own: only the tests are collected, at any depth. */
function collectTests(nodes: readonly TestNode[]): readonly TestCase[] {
  return nodes.flatMap((node) => (node.type === "test" ? [node] : collectTests(node.children)));
}

const asAllowed = (finding: RuleFinding, match: MarkerMatch): AllowedFinding => ({
  finding,
  reason: match.marker.reason,
  source: { type: "marker", path: match.path, line: match.marker.line },
});

const isMarkerFinding = (finding: RuleFinding): finding is MarkerFinding =>
  finding.kind === "test-disabled" ||
  finding.kind === "expect-count-decreased" ||
  finding.kind === "literal-changed";

function findMarker(
  finding: RuleFinding,
  markedFiles: readonly MarkedFile[],
): MarkerMatch | undefined {
  if (!isMarkerFinding(finding)) {
    return undefined;
  }
  for (const file of markedFiles) {
    const marker = file.path === finding.path ? markerInFile(finding.line, file) : undefined;
    if (marker) {
      return { path: file.path, marker };
    }
  }
  return undefined;
}

/** The line rule first; then the test rule, for the test whose span holds the line. */
function markerInFile(line: number, file: MarkedFile): MarkerWithReason | undefined {
  const byLine = markerForLine(line, file.markers);
  if (byLine) {
    return byLine;
  }
  for (const test of file.tests) {
    const byTest =
      test.line <= line && line <= test.endLine
        ? markerForLine(test.line, file.markers)
        : undefined;
    if (byTest) {
      return byTest;
    }
  }
  return undefined;
}

/** A trailing marker on the line wins over an own-line marker on the line above. */
function markerForLine(
  line: number,
  markers: readonly MarkerWithReason[],
): MarkerWithReason | undefined {
  return (
    markers.find((marker) => !marker.ownLine && marker.line === line) ??
    markers.find((marker) => marker.ownLine && marker.line === line - 1)
  );
}

export type AllowResult = {
  /** The findings that nothing allowed, then the missing reasons of markers and of entries. */
  readonly findings: readonly Finding[];
  /** The findings that a marker allowed, then those that an allow file entry allowed. */
  readonly allowed: readonly AllowedFinding[];
};

/**
 * `baseAllowFile` and `headAllowFile` are the text of `.testdiff-allow` at the merge-base and at
 * HEAD, as for `applyAllowFile`. Markers and entries cover disjoint kinds, so the order of the two
 * steps does not change the result.
 */
export function applyAllows(
  findings: readonly RuleFinding[],
  files: readonly ParsedPair[],
  baseAllowFile: string | undefined,
  headAllowFile: string | undefined,
): AllowResult {
  const byMarkers = applyMarkers(findings, files);
  const byAllowFile = applyAllowFile(byMarkers.findings, baseAllowFile, headAllowFile);
  return {
    findings: [...byAllowFile.findings, ...byMarkers.missingReasons, ...byAllowFile.missingReasons],
    allowed: [...byMarkers.allowed, ...byAllowFile.allowed],
  };
}
