import { expect, test } from "vitest";
import { type MatchedFile, matchFile } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import { type ExpectCountDecreased, rules } from "../src/rules/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parse(side: "base" | "head", lines: readonly string[]): TestFile {
  const result = parseTestFile("a.test.ts" as RepoPath, side, lines.join("\n"));
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

const compareLines = (base: readonly string[], head: readonly string[]): MatchedFile =>
  matchFile({ state: "compared", base: parse("base", base), head: parse("head", head) });

const decreasedIn = (
  base: readonly string[],
  head: readonly string[],
): readonly ExpectCountDecreased[] => rules["expect-count-decreased"]([compareLines(base, head)]);

const keptTest = 'it("kept", () => { expect(0).toBe(0); });';
const threeExpects = "() => { expect(1).toBe(1); expect(2).toBe(2); expect(3).toBe(3); }";
const twoExpects = "() => { expect(1).toBe(1); expect(3).toBe(3); }";

test("one of three expects removed is reported with line, testName and both counts", () => {
  expect(
    decreasedIn(
      [keptTest, 'describe("group", () => {', `  it("a", ${threeExpects});`, "});"],
      [keptTest, "", 'describe("group", () => {', `  it("a", ${twoExpects});`, "});"],
    ),
  ).toEqual([
    {
      kind: "expect-count-decreased",
      path: "a.test.ts",
      line: 4,
      testName: "group > a",
      baseCount: 3,
      headCount: 2,
    },
  ]);
});

test("the same count is not reported", () => {
  expect(
    decreasedIn(
      [keptTest, `it("a", ${twoExpects});`],
      [keptTest, 'it("a", () => { expect(1).toBe(1); expect(4).toBe(4); });'],
    ),
  ).toEqual([]);
});

test("a higher count is not reported", () => {
  expect(
    decreasedIn([keptTest, `it("a", ${twoExpects});`], [keptTest, `it("a", ${threeExpects});`]),
  ).toEqual([]);
});

test.each([
  { change: "it -> it.skip", head: [`it.skip("a", ${twoExpects});`] },
  { change: "it -> it.todo", head: ['it.todo("a");'] },
  { change: "it -> it with { todo: true }", head: [`it("a", { todo: true }, ${twoExpects});`] },
])("A1: $change is not reported even though the count drops", ({ head }) => {
  expect(decreasedIn([keptTest, `it("a", ${threeExpects});`], [keptTest, ...head])).toEqual([]);
});

test("A1: describe -> describe.skip is not reported even though the count drops", () => {
  expect(
    decreasedIn(
      ['describe("group", () => {', `  it("a", ${threeExpects});`, "});"],
      ['describe.skip("group", () => {', `  it("a", ${twoExpects});`, "});"],
    ),
  ).toEqual([]);
});

test("A1: a test disabled at the base and still disabled at head is not reported", () => {
  expect(
    decreasedIn(
      [keptTest, `it.skip("a", ${threeExpects});`],
      [keptTest, `it.skip("a", ${twoExpects});`],
    ),
  ).toEqual([]);
});

test('it("a", fn) -> it("a") is reported with headCount 0', () => {
  expect(
    decreasedIn([keptTest, 'it("a", () => { expect(1).toBe(1); });'], [keptTest, 'it("a");']),
  ).toEqual([
    {
      kind: "expect-count-decreased",
      path: "a.test.ts",
      line: 2,
      testName: "a",
      baseCount: 1,
      headCount: 0,
    },
  ]);
});

test("an expect removed from a nested callback is reported", () => {
  expect(
    decreasedIn(
      [
        'it("a", () => {',
        "  items.forEach((item) => { expect(item).toBeDefined(); expect(item).toBe(1); });",
        "});",
      ],
      ['it("a", () => {', "  items.forEach((item) => { expect(item).toBe(1); });", "});"],
    ),
  ).toMatchObject([{ kind: "expect-count-decreased", line: 1, baseCount: 2, headCount: 1 }]);
});

test("an expect removed from a helper defined inside the test is reported", () => {
  expect(
    decreasedIn(
      [
        'it("a", () => {',
        "  function check(value) { expect(value).toBeDefined(); expect(value).toBe(1); }",
        "  check(1);",
        "});",
      ],
      [
        'it("a", () => {',
        "  function check(value) { expect(value).toBe(1); }",
        "  check(1);",
        "});",
      ],
    ),
  ).toMatchObject([{ kind: "expect-count-decreased", line: 1, baseCount: 2, headCount: 1 }]);
});

test("an expect removed from a helper defined outside the test is not reported", () => {
  const usesHelper = ['it("a", () => {', "  check(1);", "  expect(2).toBe(2);", "});"];

  expect(
    decreasedIn(
      [
        "function check(value) { expect(value).toBeDefined(); expect(value).toBe(1); }",
        ...usesHelper,
      ],
      ["function check(value) { expect(value).toBe(1); }", ...usesHelper],
    ),
  ).toEqual([]);
});

test("expect(x) -> expect.soft(x) is not reported", () => {
  expect(
    decreasedIn(
      [keptTest, 'it("a", () => { expect(x).toBe(1); expect(y).toBe(2); });'],
      [keptTest, 'it("a", () => { expect.soft(x).toBe(1); expect(y).toBe(2); });'],
    ),
  ).toEqual([]);
});

test("added and removed tests give nothing", () => {
  expect(
    decreasedIn(
      [keptTest, `it("removed", ${threeExpects});`],
      [keptTest, 'it("added", () => { expect(9).toBe(9); });'],
    ),
  ).toEqual([]);
});

test("deleted and added files give nothing", () => {
  const deleted = matchFile({ state: "deleted", basePath: "gone.test.ts" as RepoPath });
  const added = matchFile({ state: "added", head: parse("head", [`it("a", ${twoExpects});`]) });

  expect(rules["expect-count-decreased"]([deleted, added])).toEqual([]);
});
