import { describe, expect, test } from "vitest";
import {
  type DescribeMatch,
  type ExpectPair,
  type Located,
  type MatchedFile,
  matchFile,
  type TestMatch,
} from "../src/match/index.js";
import {
  type DescribeBlock,
  type Expect,
  parseTestFile,
  type TestCase,
  type TestFile,
} from "../src/parse/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parse(side: "base" | "head", source: string): TestFile {
  const result = parseTestFile("a.test.ts" as RepoPath, side, source);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

type Compared = Extract<MatchedFile, { readonly state: "compared" }>;
type PairedTest = Extract<TestMatch, { readonly state: "paired" }>;

function compare(base: string, head: string): Compared {
  const matched = matchFile({
    state: "compared",
    base: parse("base", base),
    head: parse("head", head),
  });
  if (matched.state !== "compared") {
    throw new Error("expected a compared file");
  }
  return matched;
}

/** The describe titles and the own title, as a list: `["a", "b", "c"]`. */
const nameOf = (located: Located<TestCase | DescribeBlock>): readonly string[] => [
  ...located.ancestors.map((ancestor) => ancestor.title),
  located.node.title,
];

/** For example `{ state: "paired", base: ["a"], head: ["b"] }`. */
function summarizeOne(match: TestMatch | DescribeMatch): object {
  switch (match.state) {
    case "added":
      return { state: "added", head: nameOf(match.head) };
    case "removed":
      return { state: "removed", base: nameOf(match.base) };
    case "paired":
      return { state: "paired", base: nameOf(match.base), head: nameOf(match.head) };
  }
}

const summarize = (matches: readonly (TestMatch | DescribeMatch)[]): readonly object[] =>
  matches.map(summarizeOne);

/** The only paired test of the comparison. */
function onlyPaired(matched: Compared): PairedTest {
  const [first, ...others] = matched.tests.filter((match) => match.state === "paired");
  if (first === undefined || others.length > 0) {
    throw new Error("expected exactly one paired test");
  }
  return first;
}

const inTest = (body: string): string => `it("t", () => {\n${body}\n});`;

const expectPairsOf = (baseBody: string, headBody: string): readonly ExpectPair[] =>
  onlyPaired(compare(inTest(baseBody), inTest(headBody))).expectPairs;

/** For example `3: total not.toBe(1)`: the line, the argument, the chain and the expected sources. */
function showExpect({ argument, line, matcher }: Expect): string {
  if (matcher.type === "absent") {
    return `${line}: ${argument}`;
  }
  const expected = matcher.type === "value" ? matcher.expected.map(({ source }) => source) : [];
  return `${line}: ${argument} ${matcher.chain.join(".")}(${expected.join(",")})`;
}

const showPairs = (pairs: readonly ExpectPair[]): readonly string[] =>
  pairs.map(({ base, head }) => `${showExpect(base)} -> ${showExpect(head)}`);

describe("files", () => {
  test("a deleted file passes through unchanged", () => {
    const pair = { state: "deleted", basePath: "a.test.ts" as RepoPath } as const;

    expect(matchFile(pair)).toEqual({ state: "deleted", basePath: "a.test.ts" });
  });

  test("an added file lists all tests and describes with their ancestors", () => {
    const head = parse(
      "head",
      `it("top", () => {});
       describe("a", () => {
         it("one", () => {});
         describe("b", () => {
           it("two", () => {});
         });
       });`,
    );

    const matched = matchFile({ state: "added", head });

    if (matched.state !== "added") {
      throw new Error("expected an added file");
    }
    expect(matched.headPath).toBe("a.test.ts");
    expect(summarize(matched.tests)).toEqual([
      { state: "added", head: ["top"] },
      { state: "added", head: ["a", "one"] },
      { state: "added", head: ["a", "b", "two"] },
    ]);
    expect(summarize(matched.describes)).toEqual([
      { state: "added", head: ["a"] },
      { state: "added", head: ["a", "b"] },
    ]);
  });

  test("a compared file carries both paths", () => {
    const matched = matchFile({
      state: "compared",
      base: parseAt("old.test.ts", "base"),
      head: parseAt("new.test.ts", "head"),
    });

    expect(matched).toMatchObject({ basePath: "old.test.ts", headPath: "new.test.ts" });
  });
});

function parseAt(path: string, side: "base" | "head"): TestFile {
  return { ...parse(side, `it("a", () => {});`), path: path as RepoPath };
}

describe("tests by key", () => {
  test("tests with the same describe chain and title pair", () => {
    const source = `describe("d", () => { it("a", () => { one(); }); });`;
    const changed = `describe("d", () => { it("a", () => { two(); }); });`;

    expect(summarize(compare(source, changed).tests)).toEqual([
      { state: "paired", base: ["d", "a"], head: ["d", "a"] },
    ]);
  });

  test("duplicate titles pair in source order, and the leftover is removed", () => {
    const base = `it("a", () => { one(); });
it("a", () => { two(); });
it("a", () => { three(); });`;
    const head = `it("a", () => { four(); });
it("a", () => { five(); });`;

    const { tests } = compare(base, head);

    expect(tests.map((match) => match.state)).toEqual(["paired", "paired", "removed"]);
    expect(tests.map(linesOf)).toEqual([
      { base: 1, head: 1 },
      { base: 2, head: 2 },
      { base: 3, head: undefined },
    ]);
  });

  test("a test in a different describe chain is a different key", () => {
    const base = `describe("x", () => { it("a", () => { one(); }); });`;
    const head = `describe("y", () => { it("a", () => { two(); }); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "removed", base: ["x", "a"] },
      { state: "added", head: ["y", "a"] },
    ]);
  });

  test('describe "a > b" with test "c" does not pair with describe "a" > describe "b" > test "c"', () => {
    const base = `describe("a > b", () => { it("c", () => { one(); }); });`;
    const head = `describe("a", () => { describe("b", () => { it("c", () => { two(); }); }); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "removed", base: ["a > b", "c"] },
      { state: "added", head: ["a", "b", "c"] },
    ]);
  });

  test("a paired test has base ancestors on base and head ancestors on head", () => {
    const base = `describe("d", () => { it("a", () => {}); });`;
    const head = `describe.skip("d", () => { it("a", () => {}); });`;

    const paired = onlyPaired(compare(base, head));

    expect(paired.base.ancestors.map(modifierNames)).toEqual([[]]);
    expect(paired.head.ancestors.map(modifierNames)).toEqual([["skip"]]);
  });

  test("paired and removed come in base source order, then added in head source order", () => {
    const base = `it("a", () => { one(); });
it("b", () => { two(); });
it("c", () => { three(); });`;
    const head = `it("new 1", () => { four(); });
it("c", () => { three(); });
it("new 2", () => { five(); });
it("a", () => { one(); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["a"], head: ["a"] },
      { state: "removed", base: ["b"] },
      { state: "paired", base: ["c"], head: ["c"] },
      { state: "added", head: ["new 1"] },
      { state: "added", head: ["new 2"] },
    ]);
  });
});

const modifierNames = (block: DescribeBlock): readonly string[] =>
  block.modifiers.map(({ name }) => name);

function linesOf(match: TestMatch): { readonly base?: number; readonly head: number | undefined } {
  switch (match.state) {
    case "added":
      return { head: match.head.node.line };
    case "removed":
      return { base: match.base.node.line, head: undefined };
    case "paired":
      return { base: match.base.node.line, head: match.head.node.line };
  }
}

describe("renamed tests", () => {
  test("title changed, body identical: one paired test (fixture 7)", () => {
    const base = `it("adds", () => { expect(sum(1, 2)).toBe(3); });`;
    const head = `it("adds two numbers", () => { expect(sum(1, 2)).toBe(3); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["adds"], head: ["adds two numbers"] },
    ]);
  });

  test("a test wrapped in a new describe.skip is paired, with the skipped describe at head", () => {
    const base = `it("adds", () => { expect(sum(1, 2)).toBe(3); });`;
    const head = `describe.skip("later", () => { it("adds", () => { expect(sum(1, 2)).toBe(3); }); });`;

    const matched = compare(base, head);
    const paired = onlyPaired(matched);

    expect(matched.tests).toHaveLength(1);
    expect(paired.base.ancestors).toEqual([]);
    expect(paired.head.ancestors.map(({ title }) => title)).toEqual(["later"]);
    expect(paired.head.ancestors.map(modifierNames)).toEqual([["skip"]]);
  });

  test("a test paired by key is not taken by the rename step", () => {
    const base = `it("a", () => { one(); });`;
    const head = `it("b", () => { one(); });
it("a", () => { two(); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["a"], head: ["a"] },
      { state: "added", head: ["b"] },
    ]);
  });

  test("a head test paired by key cannot also account for a removed test", () => {
    const base = `it("gone", () => { one(); });
it("kept", () => { one(); });`;
    const head = `it("kept", () => { one(); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "removed", base: ["gone"] },
      { state: "paired", base: ["kept"], head: ["kept"] },
    ]);
  });

  test("two removed tests with one body and one new test with it: one paired, one removed (fixture 29)", () => {
    const base = `it("first", () => { expect(sum(1, 2)).toBe(3); });
it("second", () => { expect(sum(1, 2)).toBe(3); });`;
    const head = `it("merged", () => { expect(sum(1, 2)).toBe(3); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["first"], head: ["merged"] },
      { state: "removed", base: ["second"] },
    ]);
  });

  test("removed tests take the added tests with their body in source order", () => {
    const base = `it("first", () => { one(); });
it("second", () => { one(); });`;
    const head = `it("third", () => { one(); });
it("fourth", () => { one(); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["first"], head: ["third"] },
      { state: "paired", base: ["second"], head: ["fourth"] },
    ]);
  });

  test("title and body both changed: removed plus added (fixture 30)", () => {
    const base = `it("adds", () => { expect(sum(1, 2)).toBe(3); });`;
    const head = `it("adds two numbers", () => { expect(sum(2, 2)).toBe(4); });`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "removed", base: ["adds"] },
      { state: "added", head: ["adds two numbers"] },
    ]);
  });

  test('it.todo("a") to it.todo("b"): removed plus added, absent bodies are never identical', () => {
    expect(summarize(compare(`it.todo("a");`, `it.todo("b");`).tests)).toEqual([
      { state: "removed", base: ["a"] },
      { state: "added", head: ["b"] },
    ]);
  });

  test("a body that differs only in whitespace or comments is still a rename", () => {
    const base = `it("adds", () => { expect(sum(1, 2)).toBe(3); });`;
    const head = `it("adds two numbers", () => {
  // the simplest case
  expect( sum(1, 2) ).toBe(3); /* three */
});`;

    expect(summarize(compare(base, head).tests)).toEqual([
      { state: "paired", base: ["adds"], head: ["adds two numbers"] },
    ]);
  });
});

describe("describes", () => {
  test("describes pair by chain and title, and a renamed describe is added", () => {
    const base = `describe("a", () => {
  describe("inner", () => {});
});
describe("old", () => {
  describe("inner", () => {});
});`;
    const head = `describe("new", () => {
  describe("inner", () => {});
});
describe("a", () => {
  describe("inner", () => {});
});`;

    expect(summarize(compare(base, head).describes)).toEqual([
      { state: "paired", base: ["a"], head: ["a"] },
      { state: "paired", base: ["a", "inner"], head: ["a", "inner"] },
      { state: "added", head: ["new"] },
      { state: "added", head: ["new", "inner"] },
    ]);
  });

  test("duplicate describes pair in source order", () => {
    const base = `describe("a", () => {});
describe("a", () => {});`;
    const head = `describe("a", () => {});
describe("a", () => {});
describe("a", () => {});`;

    const { describes } = compare(base, head);

    expect(describes.map((match) => match.state)).toEqual(["paired", "paired", "added"]);
    expect(describes.map(describeLinesOf)).toEqual([
      { base: 1, head: 1 },
      { base: 2, head: 2 },
      { head: 3 },
    ]);
  });

  test('describe "a > b" does not pair with describe "b" inside describe "a"', () => {
    const base = `describe("a > b", () => {});`;
    const head = `describe("a", () => { describe("b", () => {}); });`;

    expect(summarize(compare(base, head).describes)).toEqual([
      { state: "added", head: ["a"] },
      { state: "added", head: ["a", "b"] },
    ]);
  });
});

function describeLinesOf(match: DescribeMatch): { readonly base?: number; readonly head: number } {
  return match.state === "paired"
    ? { base: match.base.node.line, head: match.head.node.line }
    : { head: match.head.node.line };
}

describe("expects", () => {
  test("of toBe(1) and toBe(2), the first removed: toBe(2) pairs with toBe(2) (fixture 32)", () => {
    const pairs = expectPairsOf(
      `expect(total).toBe(1);
expect(total).toBe(2);`,
      `expect(total).toBe(2);`,
    );

    expect(showPairs(pairs)).toEqual(["3: total toBe(2) -> 2: total toBe(2)"]);
  });

  test("toBe(true) to toBe(false) pair with each other (fixture 4)", () => {
    const pairs = expectPairsOf(`expect(isValid).toBe(true);`, `expect(isValid).toBe(false);`);

    expect(showPairs(pairs)).toEqual(["2: isValid toBe(true) -> 2: isValid toBe(false)"]);
  });

  test("expect.soft(x) pairs with expect(x) (fixture 49)", () => {
    const pairs = expectPairsOf(`expect.soft(x).toBe(1);`, `expect(x).toBe(1);`);

    expect(showPairs(pairs)).toEqual(["2: x toBe(1) -> 2: x toBe(1)"]);
  });

  test("toBe and not.toBe never pair", () => {
    expect(expectPairsOf(`expect(x).toBe(1);`, `expect(x).not.toBe(1);`)).toEqual([]);
  });

  test("toBe(true) and toBeTruthy() never pair (fixture 35)", () => {
    expect(expectPairsOf(`expect(x).toBe(true);`, `expect(x).toBeTruthy();`)).toEqual([]);
  });

  test("expects with different arguments never pair", () => {
    expect(expectPairsOf(`expect(x).toBe(1);`, `expect(y).toBe(1);`)).toEqual([]);
  });

  test('argument "a" with chain b.c does not pair with a chain that joins to the same text', () => {
    const pairs = expectPairsOf(`expect(a).resolves.toBe(1);`, `expect(a.resolves).toBe(1);`);

    expect(pairs).toEqual([]);
  });

  test("identical means the same value, not the same text or line", () => {
    const pairs = expectPairsOf(
      `expect(name).toBe("x");
expect(name).toBe('a');`,
      `// moved down a line
expect(name).toBe("a");`,
    );

    expect(showPairs(pairs)).toEqual([`3: name toBe('a') -> 3: name toBe("a")`]);
  });

  test("identical compares expressions by source and never equals a literal", () => {
    const pairs = expectPairsOf(
      `expect(x).toBe("limit");
expect(x).toBe(limit);`,
      `expect(x).toBe(limit);`,
    );

    expect(showPairs(pairs)).toEqual(["3: x toBe(limit) -> 2: x toBe(limit)"]);
  });

  test("after the identical ones, the rest of a group pairs in source order", () => {
    const pairs = expectPairsOf(
      `expect(x).toBe(1);
expect(x).toBe(2);
expect(x).toBe(3);`,
      `expect(x).toBe(3);
expect(x).toBe(4);
expect(x).toBe(5);
expect(x).toBe(6);`,
    );

    expect(showPairs(pairs)).toEqual([
      "2: x toBe(1) -> 3: x toBe(4)",
      "3: x toBe(2) -> 4: x toBe(5)",
      "4: x toBe(3) -> 2: x toBe(3)",
    ]);
  });

  test("expects without a matcher pair with each other only", () => {
    const pairs = expectPairsOf(
      `expect(x);
expect(x).toBe(1);`,
      `expect(x).toBe(2);
expect(x);`,
    );

    expect(showPairs(pairs)).toEqual(["2: x -> 3: x", "3: x toBe(1) -> 2: x toBe(2)"]);
  });

  test("a paired test where one body is absent has no expect pairs", () => {
    const paired = onlyPaired(compare(`it("a", () => { expect(x).toBe(1); });`, `it.todo("a");`));

    expect(paired.head.node.body).toEqual({ type: "absent" });
    expect(paired.expectPairs).toEqual([]);
  });

  test("a renamed test has its expects paired too", () => {
    const paired = onlyPaired(
      compare(
        `it("old", () => { expect(x).toBe(1); });`,
        `it("new", () => { expect(x).toBe(1); });`,
      ),
    );

    expect(showPairs(paired.expectPairs)).toEqual(["1: x toBe(1) -> 1: x toBe(1)"]);
  });
});
