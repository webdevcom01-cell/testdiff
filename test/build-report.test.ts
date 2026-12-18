import { expect, test } from "vitest";
import type { Comparison } from "../src/git/index.js";
import { buildReport } from "../src/report/index.js";
import type { Finding } from "../src/rules/index.js";
import type { CommitHash } from "../src/shared/types.js";

const comparison: Comparison = {
  baseRef: "develop",
  mergeBase: "aaa" as CommitHash,
  head: "bbb" as CommitHash,
  changes: { added: [], deleted: [], modified: [], renamed: [] },
};

const fileDeleted = (path: string): Finding => ({ kind: "file-deleted", path });

const onlyAdded = (path: string, line: number, name = "adds"): Finding => ({
  kind: "only-added",
  path,
  line,
  target: { type: "test", name },
});

const expectCountDecreased = (path: string, line: number): Finding => ({
  kind: "expect-count-decreased",
  path,
  line,
  testName: "adds",
  baseCount: 2,
  headCount: 1,
});

const testDeleted = (path: string, baseLine: number, testName = "adds"): Finding => ({
  kind: "test-deleted",
  path,
  testName,
  basePath: path,
  baseLine,
});

test("no findings give a clean outcome", () => {
  expect(buildReport(comparison, [])).toEqual({
    type: "clean",
    report: {
      schemaVersion: 1,
      base: { ref: "develop", mergeBase: "aaa" },
      head: { commit: "bbb" },
      findings: [],
    },
  });
});

test("findings give a findings outcome", () => {
  expect(buildReport(comparison, [fileDeleted("a.test.ts")])).toEqual({
    type: "findings",
    report: {
      schemaVersion: 1,
      base: { ref: "develop", mergeBase: "aaa" },
      head: { commit: "bbb" },
      findings: [{ kind: "file-deleted", path: "a.test.ts" }],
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

  expect(buildReport(comparison, sorted.toReversed()).report.findings).toEqual(sorted);
});

const findingsOf = (findings: readonly Finding[]): readonly Finding[] =>
  buildReport(comparison, findings).report.findings;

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
