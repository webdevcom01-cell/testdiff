import { expect, test } from "vitest";
import { type Located, type MatchedFile, matchFile, type TestCase } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import { disabledBy, rules, type TestDisabled } from "../src/rules/index.js";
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

const disabledIn = (base: readonly string[], head: readonly string[]): readonly TestDisabled[] =>
  rules["test-disabled"]([compareLines(base, head)]);

/** The located tests of a file, in source order, for the predicate tests. */
function locatedTests(lines: readonly string[]): readonly Located<TestCase>[] {
  const file = matchFile({ state: "added", head: parse("head", lines) });
  if (file.state !== "added") {
    throw new Error("expected an added file");
  }
  return file.tests.map((item) => item.head);
}

const keptTest = 'it("kept", () => { expect(1).toBe(1); });';
const body = "() => { expect(2).toBe(2); }";

test.each([
  {
    change: "it -> it.skip",
    base: [`it("a", ${body});`],
    head: [`it.skip("a", ${body});`],
    modifier: "skip",
    line: 2,
  },
  {
    change: "it -> it.todo",
    base: [`it("a", ${body});`],
    head: ['it.todo("a");'],
    modifier: "todo",
    line: 2,
  },
  {
    change: "it -> xit",
    base: [`it("a", ${body});`],
    head: [`xit("a", ${body});`],
    modifier: "skip",
    line: 2,
  },
  {
    change: "test -> xtest",
    base: [`test("a", ${body});`],
    head: [`xtest("a", ${body});`],
    modifier: "skip",
    line: 2,
  },
  {
    change: "it -> it with { skip: true }",
    base: [`it("a", ${body});`],
    // The option sits two lines below the test, so `line` must be the modifier's line.
    head: ["it(", '  "a",', "  { skip: true },", `  ${body},`, ");"],
    modifier: "skip",
    line: 4,
  },
  {
    change: "it -> it with { todo: true }",
    base: [`it("a", ${body});`],
    head: [`it("a", { todo: true }, ${body});`],
    modifier: "todo",
    line: 2,
  },
])("$change is reported on the test", ({ base, head, modifier, line }) => {
  expect(disabledIn([keptTest, ...base], [keptTest, ...head])).toEqual([
    { kind: "test-disabled", path: "a.test.ts", line, testName: "a", modifier, appliedTo: "test" },
  ]);
});

test.each([
  { head: "describe.skip", modifier: "skip" },
  { head: "describe.todo", modifier: "todo" },
  { head: "xdescribe", modifier: "skip" },
])("describe -> $head reports each test inside on the describe", ({ head, modifier }) => {
  const inside = [`  it("a", ${body});`, `  it("b", ${body});`, "});"];

  expect(
    disabledIn(
      [keptTest, 'describe("group", () => {', ...inside],
      [keptTest, `${head}("group", () => {`, ...inside],
    ),
  ).toEqual([
    {
      kind: "test-disabled",
      path: "a.test.ts",
      line: 2,
      testName: "group > a",
      modifier,
      appliedTo: "describe",
    },
    {
      kind: "test-disabled",
      path: "a.test.ts",
      line: 2,
      testName: "group > b",
      modifier,
      appliedTo: "describe",
    },
  ]);
});

test("a test that becomes it.skip and is wrapped in a new describe.skip gives one finding on the test", () => {
  expect(
    disabledIn(
      [keptTest, `it("a", ${body});`],
      [keptTest, 'describe.skip("new group", () => {', `  it.skip("a", ${body});`, "});"],
    ),
  ).toEqual([
    {
      kind: "test-disabled",
      path: "a.test.ts",
      line: 3,
      testName: "new group > a",
      modifier: "skip",
      appliedTo: "test",
    },
  ]);
});

test("A6: it.skip -> it.todo is not reported", () => {
  expect(disabledIn([keptTest, `it.skip("a", ${body});`], [keptTest, 'it.todo("a");'])).toEqual([]);
});

test("A6: { skip: true } -> { todo: true } is not reported", () => {
  expect(
    disabledIn(
      [keptTest, `it("a", { skip: true }, ${body});`],
      [keptTest, `it("a", { todo: true }, ${body});`],
    ),
  ).toEqual([]);
});

test("A6: it.skip inside a describe that becomes describe.skip is not reported", () => {
  expect(
    disabledIn(
      ['describe("group", () => {', `  it.skip("a", ${body});`, "});"],
      ['describe.skip("group", () => {', `  it.skip("a", ${body});`, "});"],
    ),
  ).toEqual([]);
});

test("A6: a test disabled through a describe at the base that is it.skip at head is not reported", () => {
  expect(
    disabledIn(
      ['describe.skip("group", () => {', `  it("a", ${body});`, "});"],
      ['describe("group", () => {', `  it.skip("a", ${body});`, "});"],
    ),
  ).toEqual([]);
});

test("a renamed test that also gains .skip is reported under its head name", () => {
  expect(
    disabledIn(
      [keptTest, `it("old title", ${body});`],
      [keptTest, `it.skip("new title", ${body});`],
    ),
  ).toEqual([
    {
      kind: "test-disabled",
      path: "a.test.ts",
      line: 2,
      testName: "new title",
      modifier: "skip",
      appliedTo: "test",
    },
  ]);
});

test("a new test added as it.skip is not reported", () => {
  expect(disabledIn([keptTest], [keptTest, `it.skip("new", ${body});`])).toEqual([]);
});

test("it.only.skip at head is reported as skip", () => {
  expect(
    disabledIn([keptTest, `it("a", ${body});`], [keptTest, `it.only.skip("a", ${body});`]),
  ).toMatchObject([{ kind: "test-disabled", line: 2, modifier: "skip", appliedTo: "test" }]);
});

test("disabledBy: a plain test in a plain describe is not disabled", () => {
  const [located] = locatedTests(['describe("group", () => {', `  it("a", ${body});`, "});"]);

  expect(located && disabledBy(located)).toBeUndefined();
});

test("disabledBy: a test's own modifier disables it", () => {
  const [located] = locatedTests([keptTest, 'it.todo("a");']).slice(1);

  expect(located && disabledBy(located)).toEqual({ modifier: "todo", line: 2, appliedTo: "test" });
});

test("disabledBy: of two skipped describes the innermost is returned", () => {
  const [located] = locatedTests([
    'describe.skip("outer", () => {',
    '  describe.todo("inner", () => {',
    `    it("a", ${body});`,
    "  });",
    "});",
  ]);

  expect(located && disabledBy(located)).toEqual({
    modifier: "todo",
    line: 2,
    appliedTo: "describe",
  });
});
