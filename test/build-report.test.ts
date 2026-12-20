import { expect, test } from "vitest";
import type { Comparison } from "../src/git/index.js";
import { buildReport } from "../src/report/index.js";
import type {
  AllowedFinding,
  AllowMissingReason,
  Finding,
  RuleFinding,
} from "../src/rules/index.js";
import type { CommitHash } from "../src/shared/types.js";

const comparison: Comparison = {
  baseRef: "develop",
  mergeBase: "aaa" as CommitHash,
  head: "bbb" as CommitHash,
  changes: { added: [], deleted: [], modified: [], renamed: [] },
};

const fileDeleted = (path: string): RuleFinding => ({ kind: "file-deleted", path });

const onlyAdded = (path: string, line: number, name = "adds"): RuleFinding => ({
  kind: "only-added",
  path,
  line,
  target: { type: "test", name },
});

const expectCountDecreased = (path: string, line: number): RuleFinding => ({
  kind: "expect-count-decreased",
  path,
  line,
  testName: "adds",
  baseCount: 2,
  headCount: 1,
});

const testDeleted = (path: string, baseLine: number, testName = "adds"): RuleFinding => ({
  kind: "test-deleted",
  path,
  testName,
  basePath: path,
  baseLine,
});

const missingReason = (path: string, line: number): AllowMissingReason => ({
  kind: "allow-missing-reason",
  path,
  line,
  source: "allow-file",
});

const allowedBy = (finding: RuleFinding, line: number): AllowedFinding => ({
  finding,
  reason: "intended",
  source: { type: "allow-file", line },
});

test("no findings give a clean outcome", () => {
  expect(buildReport(comparison, [], [])).toEqual({
    type: "clean",
    report: {
      schemaVersion: 1,
      base: { ref: "develop", mergeBase: "aaa" },
      head: { commit: "bbb" },
      findings: [],
      allowed: [],
    },
  });
});

test("findings give a findings outcome", () => {
  expect(buildReport(comparison, [fileDeleted("a.test.ts")], [])).toEqual({
    type: "findings",
    report: {
      schemaVersion: 1,
      base: { ref: "develop", mergeBase: "aaa" },
      head: { commit: "bbb" },
      findings: [{ kind: "file-deleted", path: "a.test.ts" }],
      allowed: [],
    },
  });
});

test("findings are sorted by path, then line, then kind", () => {
  const sorted = [
    fileDeleted("B.test.ts"),
    // Without `line` it sorts as line 0, even though `baseLine` is 99.
    testDeleted("a.test.ts", 99),
    onlyAdded("a.test.ts", 2),
    expectCountDecreased("a.test.ts", 10),
    onlyAdded("a.test.ts", 10),
    fileDeleted("b.test.ts"),
  ];

  expect(buildReport(comparison, sorted.toReversed(), []).report.findings).toEqual(sorted);
});

const findingsOf = (findings: readonly Finding[]): readonly Finding[] =>
  buildReport(comparison, findings, []).report.findings;

test("two test-deleted findings in the same file are ordered by baseLine", () => {
  const sorted = [testDeleted("a.test.ts", 4), testDeleted("a.test.ts", 12)];

  expect(findingsOf(sorted)).toEqual(sorted);
  expect(findingsOf(sorted.toReversed())).toEqual(sorted);
});

test("two test-deleted findings with the same baseLine are ordered by testName", () => {
  // Code unit order, not locale order: "B" sorts before "a".
  const sorted = [testDeleted("a.test.ts", 4, "B"), testDeleted("a.test.ts", 4, "a")];

  expect(findingsOf(sorted)).toEqual(sorted);
  expect(findingsOf(sorted.toReversed())).toEqual(sorted);
});

test("two only-added findings with the same path and line are ordered by target.name", () => {
  const sorted = [onlyAdded("a.test.ts", 3, "B"), onlyAdded("a.test.ts", 3, "a")];

  expect(findingsOf(sorted)).toEqual(sorted);
  expect(findingsOf(sorted.toReversed())).toEqual(sorted);
});

test("allowed findings alone give a clean outcome", () => {
  const allowed = [allowedBy(fileDeleted("a.test.ts"), 1)];

  expect(buildReport(comparison, [], allowed)).toEqual({
    type: "clean",
    report: {
      schemaVersion: 1,
      base: { ref: "develop", mergeBase: "aaa" },
      head: { commit: "bbb" },
      findings: [],
      allowed,
    },
  });
});

test("the report fields come in the documented order", () => {
  const { report } = buildReport(comparison, [fileDeleted("a.test.ts")], []);

  expect(Object.keys(report)).toEqual(["schemaVersion", "base", "head", "findings", "allowed"]);
});

test("allowed findings are sorted by their finding, in the order of findings", () => {
  const sorted = [
    allowedBy(testDeleted("a.test.ts", 9), 3),
    allowedBy(onlyAdded("a.test.ts", 2), 1),
    allowedBy(fileDeleted("b.test.ts"), 2),
  ];

  const { report } = buildReport(comparison, [], sorted.toReversed());

  expect(report.allowed).toEqual(sorted);
});

test("allow-missing-reason sorts by path, then line, then kind", () => {
  const sorted = [
    missingReason(".testdiff-allow", 4),
    missingReason("a.test.ts", 3),
    expectCountDecreased("a.test.ts", 3),
    missingReason("a.test.ts", 7),
  ];

  expect(findingsOf(sorted.toReversed())).toEqual(sorted);
});
