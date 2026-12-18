import { expect, test } from "vitest";
import { type MatchedFile, matchFile } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import { rules, testNameOf } from "../src/rules/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parse(path: string, side: "base" | "head", lines: readonly string[]): TestFile {
  const result = parseTestFile(path as RepoPath, side, lines.join("\n"));
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

type Version = { readonly path: string; readonly lines: readonly string[] };

const compare = (base: Version, head: Version): MatchedFile =>
  matchFile({
    state: "compared",
    base: parse(base.path, "base", base.lines),
    head: parse(head.path, "head", head.lines),
  });

/** Both versions at `a.test.ts`. */
const compareLines = (base: readonly string[], head: readonly string[]): MatchedFile =>
  compare({ path: "a.test.ts", lines: base }, { path: "a.test.ts", lines: head });

const keptTest = 'it("kept", () => { expect(1).toBe(1); });';

test("a removed test is reported with all four fields", () => {
  const file = compareLines(
    [keptTest, "", 'it("gone", () => { expect(2).toBe(2); });'],
    [keptTest],
  );

  expect(rules["test-deleted"]([file])).toEqual([
    {
      kind: "test-deleted",
      path: "a.test.ts",
      testName: "gone",
      basePath: "a.test.ts",
      baseLine: 3,
    },
  ]);
});

test("in a renamed file, path is the head path and basePath the base path", () => {
  const file = compare(
    { path: "old.test.ts", lines: [keptTest, 'it("gone", () => { expect(2).toBe(2); });'] },
    { path: "new.test.ts", lines: [keptTest] },
  );

  expect(rules["test-deleted"]([file])).toEqual([
    {
      kind: "test-deleted",
      path: "new.test.ts",
      testName: "gone",
      basePath: "old.test.ts",
      baseLine: 2,
    },
  ]);
});

test("a renamed test with the same body is not reported", () => {
  const file = compareLines(
    [keptTest, 'it("old title", () => { expect(2).toBe(2); });'],
    [keptTest, 'it("new title", () => { expect(2).toBe(2); });'],
  );

  expect(rules["test-deleted"]([file])).toEqual([]);
});

test("a deleted file gives no test-deleted", () => {
  const file = matchFile({ state: "deleted", basePath: "a.test.ts" as RepoPath });

  expect(rules["test-deleted"]([file])).toEqual([]);
});

test("a removed it.skip and a removed it.todo are reported", () => {
  const file = compareLines(
    [keptTest, 'it.skip("skipped", () => { expect(2).toBe(2); });', 'it.todo("planned");'],
    [keptTest],
  );

  expect(rules["test-deleted"]([file])).toMatchObject([
    { kind: "test-deleted", testName: "skipped", baseLine: 2 },
    { kind: "test-deleted", testName: "planned", baseLine: 3 },
  ]);
});

test('nested describes give testName "outer > inner > title"', () => {
  const file = compareLines(
    [
      'describe("outer", () => {',
      '  describe("inner", () => {',
      `    ${keptTest}`,
      '    it("title", () => { expect(2).toBe(2); });',
      "  });",
      "});",
    ],
    ['describe("outer", () => {', '  describe("inner", () => {', `    ${keptTest}`, "  });", "});"],
  );

  expect(rules["test-deleted"]([file])).toMatchObject([
    { testName: "outer > inner > title", baseLine: 4 },
  ]);
});

test('testNameOf of a nested describe gives "outer > inner"', () => {
  const file = matchFile({
    state: "added",
    head: parse("a.test.ts", "head", [
      'describe("outer", () => {',
      '  describe("inner", () => {',
      `    ${keptTest}`,
      "  });",
      "});",
    ]),
  });
  if (file.state !== "added") {
    throw new Error("expected an added file");
  }

  expect(file.describes.map((describe) => testNameOf(describe.head))).toEqual([
    "outer",
    "outer > inner",
  ]);
});
