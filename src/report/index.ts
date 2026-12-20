import type { Comparison } from "../git/index.js";
import type { AllowedFinding, Finding } from "../rules/index.js";
import type { NonEmpty } from "../shared/types.js";

export type Report<F extends readonly Finding[] = readonly Finding[]> = {
  readonly schemaVersion: 1;
  readonly base: { readonly ref: string; readonly mergeBase: string };
  readonly head: { readonly commit: string };
  readonly findings: F;
  /** Always present, and sorted by `finding` in the order of `findings`. */
  readonly allowed: readonly AllowedFinding[];
};

export type ReportOutcome =
  | { readonly type: "clean"; readonly report: Report<readonly []> }
  | { readonly type: "findings"; readonly report: Report<NonEmpty<Finding>> };

export function buildReport(
  comparison: Comparison,
  findings: readonly Finding[],
  allowed: readonly AllowedFinding[],
): ReportOutcome {
  const header: Omit<Report, "findings" | "allowed"> = {
    schemaVersion: 1,
    base: { ref: comparison.baseRef, mergeBase: comparison.mergeBase },
    head: { commit: comparison.head },
  };
  const sorted = findings.toSorted(compareFindings);
  const sortedAllowed = allowed.toSorted((a, b) => compareFindings(a.finding, b.finding));
  // The outcome depends on `findings` only: allowed findings never fail the run.
  return isNonEmpty(sorted)
    ? { type: "findings", report: { ...header, findings: sorted, allowed: sortedAllowed } }
    : { type: "clean", report: { ...header, findings: [], allowed: sortedAllowed } };
}

function compareFindings(a: Finding, b: Finding): number {
  return (
    compareText(a.path, b.path) ||
    lineOf(a) - lineOf(b) ||
    compareText(a.kind, b.kind) ||
    // Tie-breakers: without them, findings that share path, line and kind keep their input order.
    baseLineOf(a) - baseLineOf(b) ||
    compareText(nameOf(a), nameOf(b))
  );
}

// Not localeCompare: the order must not depend on the machine's locale.
function compareText(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

function lineOf(finding: Finding): number {
  return "line" in finding ? finding.line : 0;
}

function baseLineOf(finding: Finding): number {
  return "baseLine" in finding ? finding.baseLine : 0;
}

function nameOf(finding: Finding): string {
  if ("testName" in finding) {
    return finding.testName;
  }
  return "target" in finding ? finding.target.name : "";
}

function isNonEmpty<T>(items: readonly T[]): items is NonEmpty<T> {
  return items.length > 0;
}
