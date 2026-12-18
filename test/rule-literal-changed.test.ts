import { expect, test } from "vitest";
import { type MatchedFile, matchFile } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import { type LiteralChanged, rules } from "../src/rules/index.js";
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

const changedIn = (base: readonly string[], head: readonly string[]): readonly LiteralChanged[] =>
  rules["literal-changed"]([compareLines(base, head)]);

/** One test "a" whose body is the given statement, on both sides. */
const changedInTest = (baseStatement: string, headStatement: string): readonly LiteralChanged[] =>
  changedIn([`it("a", () => { ${baseStatement} });`], [`it("a", () => { ${headStatement} });`]);

test("toBe(true) -> toBe(false) is reported with line, testName, matcher and both sources", () => {
  expect(
    changedIn(
      [
        'describe("group", () => {',
        '  it("a", () => {',
        "    expect(x).toBe(true);",
        "  });",
        "});",
      ],
      [
        'describe("group", () => {',
        '  it("a", () => {',
        "",
        "    expect(x).toBe(false);",
        "  });",
        "});",
      ],
    ),
  ).toEqual([
    {
      kind: "literal-changed",
      path: "a.test.ts",
      line: 4,
      testName: "group > a",
      matcher: "toBe",
      baseExpected: "true",
      headExpected: "false",
    },
  ]);
});

test("not.toBe(1) -> not.toBe(2) is reported with matcher not.toBe", () => {
  expect(changedInTest("expect(x).not.toBe(1);", "expect(x).not.toBe(2);")).toMatchObject([
    { kind: "literal-changed", matcher: "not.toBe", baseExpected: "1", headExpected: "2" },
  ]);
});

test.each([
  { base: "{ a: 1 }", head: "{ a: 2 }" },
  { base: "[1, 2]", head: "[2, 1]" },
])("toEqual($base) -> toEqual($head) is reported", ({ base, head }) => {
  expect(changedInTest(`expect(x).toEqual(${base});`, `expect(x).toEqual(${head});`)).toEqual([
    {
      kind: "literal-changed",
      path: "a.test.ts",
      line: 1,
      testName: "a",
      matcher: "toEqual",
      baseExpected: base,
      headExpected: head,
    },
  ]);
});

test.each([
  { base: "'a'", head: '"a"' },
  { base: "1", head: "1.0" },
  { base: "{ a: 1, b: 2 }", head: "{ b: 2, a: 1 }" },
  { base: "{ a: 1 }", head: "{ a: 1 }" },
])("toEqual($base) -> toEqual($head) is not reported", ({ base, head }) => {
  expect(changedInTest(`expect(x).toEqual(${base});`, `expect(x).toEqual(${head});`)).toEqual([]);
});

test("toBeCloseTo(0.3, 5) -> toBeCloseTo(0.3, 6) is one finding with every argument source", () => {
  expect(changedInTest("expect(x).toBeCloseTo(0.3, 5);", "expect(x).toBeCloseTo(0.3, 6);")).toEqual(
    [
      {
        kind: "literal-changed",
        path: "a.test.ts",
        line: 1,
        testName: "a",
        matcher: "toBeCloseTo",
        baseExpected: "0.3, 5",
        headExpected: "0.3, 6",
      },
    ],
  );
});

test("two changed positions in one expect pair are one finding", () => {
  expect(
    changedInTest("expect(x).toBeCloseTo(0.3, 5);", "expect(x).toBeCloseTo(0.4, 6);"),
  ).toHaveLength(1);
});

test("toHaveBeenCalledWith(1) -> toHaveBeenCalledWith(1, 2) is not reported", () => {
  expect(
    changedInTest(
      "expect(spy).toHaveBeenCalledWith(1);",
      "expect(spy).toHaveBeenCalledWith(1, 2);",
    ),
  ).toEqual([]);
});

test.each([
  { base: "true", head: "expected" },
  { base: "expected", head: "true" },
])("known gap: toBe($base) -> toBe($head) is not reported", ({ base, head }) => {
  expect(changedInTest(`expect(x).toBe(${base});`, `expect(x).toBe(${head});`)).toEqual([]);
});

test("an inline snapshot whose content changes is not reported", () => {
  expect(
    changedInTest(
      'expect(x).toMatchInlineSnapshot(`"a"`);',
      'expect(x).toMatchInlineSnapshot(`"b"`);',
    ),
  ).toEqual([]);
});

test("toBe(true) -> toBeTruthy() is not reported", () => {
  expect(changedInTest("expect(x).toBe(true);", "expect(x).toBeTruthy();")).toEqual([]);
});

test("expect(x).toBe(1) -> expect.soft(x).toBe(2) is reported", () => {
  expect(changedInTest("expect(x).toBe(1);", "expect.soft(x).toBe(2);")).toMatchObject([
    { kind: "literal-changed", matcher: "toBe", baseExpected: "1", headExpected: "2" },
  ]);
});

test("of expect(total).toBe(1) and expect(total).toBe(2), the first removed is not reported", () => {
  expect(
    changedInTest("expect(total).toBe(1); expect(total).toBe(2);", "expect(total).toBe(2);"),
  ).toEqual([]);
});

test("A1: a test that becomes it.skip and changes its literal is not reported", () => {
  expect(
    changedIn(
      ['it("a", () => { expect(x).toBe(true); });'],
      ['it.skip("a", () => { expect(x).toBe(false); });'],
    ),
  ).toEqual([]);
});

test("A1: a test inside a describe that becomes describe.skip is not reported", () => {
  expect(
    changedIn(
      ['describe("group", () => {', '  it("a", () => { expect(x).toBe(true); });', "});"],
      ['describe.skip("group", () => {', '  it("a", () => { expect(x).toBe(false); });', "});"],
    ),
  ).toEqual([]);
});

test("a test that is it.skip at the base and it at head, with a changed literal, is reported", () => {
  expect(
    changedIn(
      ['it.skip("a", () => { expect(x).toBe(true); });'],
      ['it("a", () => { expect(x).toBe(false); });'],
    ),
  ).toMatchObject([{ kind: "literal-changed", baseExpected: "true", headExpected: "false" }]);
});

test("added and removed tests give nothing", () => {
  expect(
    changedIn(
      ['it("kept", () => { expect(0).toBe(0); });', 'it("removed", () => { expect(x).toBe(1); });'],
      ['it("kept", () => { expect(0).toBe(0); });', 'it("added", () => { expect(x).toBe(2); });'],
    ),
  ).toEqual([]);
});

test("deleted and added files give nothing", () => {
  const deleted = matchFile({ state: "deleted", basePath: "gone.test.ts" as RepoPath });
  const added = matchFile({
    state: "added",
    head: parse("head", ['it("a", () => { expect(x).toBe(1); });']),
  });

  expect(rules["literal-changed"]([deleted, added])).toEqual([]);
});
