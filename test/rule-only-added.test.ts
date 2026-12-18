import { expect, test } from "vitest";
import { matchFile } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import { type OnlyAdded, rules } from "../src/rules/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parse(side: "base" | "head", lines: readonly string[]): TestFile {
  const result = parseTestFile("a.test.ts" as RepoPath, side, lines.join("\n"));
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

const onlyIn = (base: readonly string[], head: readonly string[]): readonly OnlyAdded[] =>
  rules["only-added"]([
    matchFile({ state: "compared", base: parse("base", base), head: parse("head", head) }),
  ]);

const onlyInAddedFile = (head: readonly string[]): readonly OnlyAdded[] =>
  rules["only-added"]([matchFile({ state: "added", head: parse("head", head) })]);

const finding = (line: number, type: "test" | "describe", name: string): OnlyAdded => ({
  kind: "only-added",
  path: "a.test.ts",
  line,
  target: { type, name },
});

const keptTest = 'it("kept", () => { expect(1).toBe(1); });';
const body = "() => { expect(2).toBe(2); }";
const otherBody = "() => { expect(3).toBe(3); }";

test.each([
  { change: "it -> it.only", head: "it.only" },
  { change: "it -> fit", head: "fit" },
])("$change is reported on the test", ({ head }) => {
  expect(onlyIn([keptTest, `it("a", ${body});`], [keptTest, `${head}("a", ${body});`])).toEqual([
    finding(2, "test", "a"),
  ]);
});

test.each([
  { change: "describe -> describe.only", head: "describe.only" },
  { change: "describe -> fdescribe", head: "fdescribe" },
])("$change is reported on the describe", ({ head }) => {
  const inside = [`  it("a", ${body});`, "});"];

  expect(
    onlyIn(
      [keptTest, 'describe("group", () => {', ...inside],
      [keptTest, `${head}("group", () => {`, ...inside],
    ),
  ).toEqual([finding(2, "describe", "group")]);
});

test("the line is the modifier's line, not the test's", () => {
  expect(
    onlyIn([keptTest, `it("a", ${body});`], [keptTest, "it", `  .only("a", ${body});`]),
  ).toEqual([finding(3, "test", "a")]);
});

test("a new it.only in a compared file is reported", () => {
  expect(onlyIn([keptTest], [keptTest, `it.only("new", ${body});`])).toEqual([
    finding(2, "test", "new"),
  ]);
});

test("a new it.only and a new describe.only in an added file are reported", () => {
  expect(
    onlyInAddedFile([keptTest, `it.only("a", ${body});`, 'describe.only("group", () => {', "});"]),
  ).toEqual([finding(2, "test", "a"), finding(3, "describe", "group")]);
});

test.each([
  { change: "it.only -> it.only", base: "it.only", head: "it.only" },
  { change: "fit -> it.only", base: "fit", head: "it.only" },
])("already only at the base: $change is not reported", ({ base, head }) => {
  expect(
    onlyIn([keptTest, `${base}("a", ${body});`], [keptTest, `${head}("a", ${body});`]),
  ).toEqual([]);
});

test("already only at the base: describe.only -> fdescribe is not reported", () => {
  const inside = [`  it("a", ${body});`, "});"];

  expect(
    onlyIn(
      ['describe.only("group", () => {', ...inside],
      ['fdescribe("group", () => {', ...inside],
    ),
  ).toEqual([]);
});

test("A5: a renamed describe.only is reported", () => {
  const inside = [`  it("a", ${body});`, "});"];

  expect(
    onlyIn(
      ['describe.only("old", () => {', ...inside],
      ['describe.only("new", () => {', ...inside],
    ),
  ).toEqual([finding(1, "describe", "new")]);
});

test("a describe.only nested in a renamed describe is reported", () => {
  const inside = ['  describe.only("b", () => {', `    it("x", ${body});`, "  });", "});"];

  expect(
    onlyIn(['describe("a", () => {', ...inside], ['describe("a2", () => {', ...inside]),
  ).toEqual([finding(2, "describe", "a2 > b")]);
});

test("an existing it.only inside a renamed describe is not reported", () => {
  const inside = [`  it.only("x", ${body});`, "});"];

  expect(
    onlyIn(['describe("a", () => {', ...inside], ['describe("a2", () => {', ...inside]),
  ).toEqual([]);
});

test("a renamed test that also gains .only is reported under its head name", () => {
  expect(
    onlyIn([keptTest, `it("old title", ${body});`], [keptTest, `it.only("new title", ${body});`]),
  ).toEqual([finding(2, "test", "new title")]);
});

test("a test inside a new describe.only: only the describe is reported", () => {
  expect(
    onlyIn([keptTest], [keptTest, 'describe.only("group", () => {', `  it("a", ${body});`, "});"]),
  ).toEqual([finding(2, "describe", "group")]);
});

test("a test that existed, now inside describe.only, is not reported itself", () => {
  const inside = [`  it("a", ${body});`, `  it("b", ${otherBody});`, "});"];

  expect(
    onlyIn(['describe("group", () => {', ...inside], ['describe.only("group", () => {', ...inside]),
  ).toEqual([finding(1, "describe", "group")]);
});

test("it.only.skip at head is reported as only-added", () => {
  expect(
    onlyIn([keptTest, `it("a", ${body});`], [keptTest, `it.only.skip("a", ${body});`]),
  ).toEqual([finding(2, "test", "a")]);
});

test("A7: it with { only: true } is reported on the property line", () => {
  expect(
    onlyIn(
      [keptTest, `it("a", ${body});`],
      [keptTest, "it(", '  "a",', "  { only: true },", `  ${body},`, ");"],
    ),
  ).toEqual([finding(4, "test", "a")]);
});

test("A7: describe with { only: true } is reported on the describe", () => {
  const inside = [`  it("a", ${body});`, "});"];

  expect(
    onlyIn(
      [keptTest, 'describe("d", () => {', ...inside],
      [keptTest, 'describe("d", { only: true }, () => {', ...inside],
    ),
  ).toEqual([finding(2, "describe", "d")]);
});

test("removed tests and deleted files give nothing", () => {
  expect(onlyIn([keptTest, `it.only("gone", ${body});`], [keptTest])).toEqual([]);
  expect(rules["only-added"]([{ state: "deleted", basePath: "a.test.ts" as RepoPath }])).toEqual(
    [],
  );
});
