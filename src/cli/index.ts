import {
  type BadRef,
  type Comparison,
  compareRefs,
  type GitFailure,
  type NotAGitRepo,
  readFile,
} from "../git/index.js";
import {
  type FilePair,
  type MatchedFile,
  matchFile,
  type ParsedPair,
  pairFiles,
} from "../match/index.js";
import { type ParseFailure, parseTestFile } from "../parse/index.js";
import { buildReport, type ReportOutcome } from "../report/index.js";
import { type Finding, rules } from "../rules/index.js";
import type { Result } from "../shared/types.js";

export type UsageError = { readonly kind: "usage-error"; readonly argument: string };

export type ToolError = NotAGitRepo | BadRef | ParseFailure | UsageError | GitFailure;

export type Outcome = ReportOutcome | { readonly type: "tool-error"; readonly error: ToolError };

/** A new outcome type without an exit code fails to compile. */
export type ExitCodes = {
  readonly [T in Outcome["type"]]: { clean: 0; findings: 1; "tool-error": 2 }[T];
};

/** A new tool error without a message fails to compile. */
export type ErrorMessages = {
  readonly [K in ToolError["kind"]]: (error: Extract<ToolError, { readonly kind: K }>) => string;
};

export type Options = { readonly baseRef: string };

export const exitCodes: ExitCodes = { clean: 0, findings: 1, "tool-error": 2 };

export const errorMessages: ErrorMessages = {
  "not-a-git-repo": (error) => `not a git repository: ${error.directory}`,
  "bad-ref": (error) => `unknown base ref: ${error.ref}`,
  "parse-failure": (error) =>
    `cannot parse ${error.path}:${error.line} (${error.side}): ${error.message}`,
  "usage-error": (error) => `invalid argument: ${error.argument}`,
  "git-failure": (error) => `git failed: ${error.reason}`,
};

export function parseArgs(args: readonly string[]): Result<Options, UsageError> {
  const [flag, baseRef, extra] = args;
  if (flag === undefined) {
    return { ok: true, value: { baseRef: "main" } };
  }
  if (flag !== "--base" || baseRef === undefined) {
    return { ok: false, error: { kind: "usage-error", argument: flag } };
  }
  if (extra !== undefined) {
    return { ok: false, error: { kind: "usage-error", argument: extra } };
  }
  return { ok: true, value: { baseRef } };
}

export function run(args: readonly string[], directory: string): Outcome {
  const options = parseArgs(args);
  if (!options.ok) {
    return { type: "tool-error", error: options.error };
  }
  const comparison = compareRefs(directory, options.value.baseRef);
  if (!comparison.ok) {
    return { type: "tool-error", error: comparison.error };
  }
  const files: MatchedFile[] = [];
  for (const pair of pairFiles(comparison.value.changes)) {
    const parsed = parsePair(directory, comparison.value, pair);
    if (!parsed.ok) {
      return { type: "tool-error", error: parsed.error };
    }
    files.push(matchFile(parsed.value));
  }
  const findings = Object.values(rules).flatMap<Finding>((rule) => rule(files));
  // Step 5f2 passes the allowed findings from the allow module.
  return buildReport(comparison.value, findings, []);
}

/** The text after `testdiff: ` on stderr. */
export function describeError<K extends ToolError["kind"]>(
  kind: K,
  error: Extract<ToolError, { readonly kind: K }>,
): string {
  return `${kind}: ${errorMessages[kind](error)}`;
}

function parsePair(
  directory: string,
  comparison: Comparison,
  pair: FilePair,
): Result<ParsedPair, ParseFailure> {
  if (pair.state === "deleted") {
    return { ok: true, value: pair };
  }
  const headSource = readFile(directory, comparison.head, pair.headPath);
  const head = parseTestFile(pair.headPath, "head", headSource);
  if (!head.ok) {
    return head;
  }
  if (pair.state === "added") {
    return { ok: true, value: { state: "added", head: head.value } };
  }
  const baseSource = readFile(directory, comparison.mergeBase, pair.basePath);
  const base = parseTestFile(pair.basePath, "base", baseSource);
  if (!base.ok) {
    return base;
  }
  return { ok: true, value: { state: "compared", base: base.value, head: head.value } };
}
