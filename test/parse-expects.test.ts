import { describe, expect, test } from "vitest";
import {
  type Expect,
  type ExpectedArgument,
  type Matcher,
  parseTestFile,
  type TestCase,
  type TestNode,
} from "../src/parse/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parseNodes(source: string): readonly TestNode[] {
  const result = parseTestFile("a.test.ts" as RepoPath, "head", source);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value.nodes;
}

const testsIn = (nodes: readonly TestNode[]): readonly TestCase[] =>
  nodes.flatMap((node) => (node.type === "test" ? [node] : testsIn(node.children)));

/** The only test in `source`. */
function onlyTest(source: string): TestCase {
  const [first, ...others] = testsIn(parseNodes(source));
  if (first === undefined || others.length > 0) {
    throw new Error("expected exactly one test");
  }
  return first;
}

function expectsOf(source: string): readonly Expect[] {
  const { body } = onlyTest(source);
  if (body.type !== "present") {
    throw new Error("expected a body");
  }
  return body.expects;
}

const inTest = (body: string): string => `it("t", () => {\n${body}\n});`;

const expectsInTest = (body: string): readonly Expect[] => expectsOf(inTest(body));

function onlyExpect(body: string): Expect {
  const [first, ...others] = expectsInTest(body);
  if (first === undefined || others.length > 0) {
    throw new Error("expected exactly one expect");
  }
  return first;
}

const argumentsOf = (expects: readonly Expect[]): readonly string[] =>
  expects.map(({ argument }) => argument);

const chainOf = (matcher: Matcher): string =>
  matcher.type === "absent" ? "absent" : matcher.chain.join(".");

function expectedOf(body: string): readonly ExpectedArgument[] {
  const { matcher } = onlyExpect(body);
  if (matcher.type !== "value") {
    throw new Error("expected a value matcher");
  }
  return matcher.expected;
}

/** The single argument of `expect(x).toEqual(<argument>)`. */
function expectedArgument(argument: string): ExpectedArgument {
  const [first, ...others] = expectedOf(`expect(x).toEqual(${argument});`);
  if (first === undefined || others.length > 0) {
    throw new Error("expected exactly one matcher argument");
  }
  return first;
}

function canonicalOf(argument: string): string {
  const expected = expectedArgument(argument);
  if (expected.type !== "literal") {
    throw new Error(`${argument} is not a literal`);
  }
  return expected.canonical;
}

describe("which calls are expects", () => {
  test("expect counts", () => {
    expect(argumentsOf(expectsInTest("expect(a).toBe(1);"))).toEqual(["a"]);
  });

  test("expect.soft counts", () => {
    expect(argumentsOf(expectsInTest("expect.soft(a).toBe(1);"))).toEqual(["a"]);
  });

  test("expect.assertions and expect.any inside a matcher do not count", () => {
    const expects = expectsInTest("expect.assertions(1);\nexpect(a).toEqual(expect.any(Number));");
    expect(argumentsOf(expects)).toEqual(["a"]);
  });

  test.each([
    "expect.hasAssertions();",
    "expect.poll(() => a);",
    "expect.objectContaining({ a: 1 });",
    'expect["soft"](a).toBe(1);',
    "other.expect(a).toBe(1);",
  ])("%s is not an expect", (statement) => {
    expect(expectsInTest(statement)).toEqual([]);
  });

  test("the line is the line of the expect call", () => {
    const expects = expectsOf(
      'it("t", () => {\n  expect(a).toBe(1);\n\n  expect\n    .soft(b);\n});',
    );
    expect(expects.map(({ line }) => line)).toEqual([2, 4]);
  });
});

describe("which expects belong to a test", () => {
  test("expects in nested callbacks count", () => {
    const expects = expectsInTest(
      "items.forEach((item) => { expect(item).toBe(1); });\nif (a) { [1].map(function () { return () => expect(b).toBe(2); }); }",
    );
    expect(argumentsOf(expects)).toEqual(["item", "b"]);
  });

  test("expects in a helper defined inside the test count", () => {
    const expects = expectsInTest(
      "function check(value) { expect(value).toBe(1); }\nconst verify = (value) => expect(value).toBe(2);\ncheck(a);",
    );
    expect(argumentsOf(expects)).toEqual(["value", "value"]);
  });

  test("expects in a helper defined outside the test do not count", () => {
    const expects = expectsOf(
      `function check(value) { expect(value).toBe(1); }\n${inTest("check(a);\nexpect(b).toBe(2);")}`,
    );
    expect(argumentsOf(expects)).toEqual(["b"]);
  });

  test("hooks and describe bodies give no expects", () => {
    const expects = expectsOf(
      `beforeEach(() => { expect(1).toBe(1); });\ndescribe("d", () => {\nexpect(2).toBe(2);\nafterEach(() => { expect(3).toBe(3); });\n${inTest("expect(4).toBe(4);")}\n});`,
    );
    expect(argumentsOf(expects)).toEqual(["4"]);
  });

  test("an expect inside the argument of another expect counts, outer first", () => {
    const expects = expectsInTest("expect(() => { expect(a).toBe(1); }).not.toThrow();");
    expect(expects.map(({ matcher }) => chainOf(matcher))).toEqual(["not.toThrow", "toBe"]);
    expect(argumentsOf(expects)).toEqual(["()=>{expect(a).toBe(1);}", "a"]);
  });

  test("an expect inside the argument of a matcher counts", () => {
    const expects = expectsInTest("expect(a).toEqual(pick(() => expect(b).toBe(1)));");
    expect(expects.map(({ matcher }) => chainOf(matcher))).toEqual(["toEqual", "toBe"]);
  });

  test(".skip and expect( inside comments and strings give no expects", () => {
    const test = onlyTest(
      inTest(
        '// expect(1).toBe(1); it.skip("x")\n/* expect(2).toBe(2) .skip */\nconst text = "expect(3).toBe(3) .skip";\nconst other = `expect(4).toBe(4)`;',
      ),
    );
    expect(test.modifiers).toEqual([]);
    expect(test.body).toMatchObject({ type: "present", expects: [] });
  });

  test("a body that is not a function keeps expects: []", () => {
    const test = onlyTest('const body = () => { expect(a).toBe(1); };\nit("t", body);');
    expect(test.body).toMatchObject({ type: "present", expects: [] });
  });

  test('it.todo("x") stays absent', () => {
    expect(onlyTest('it.todo("x");').body).toEqual({ type: "absent" });
  });
});

describe("expect argument", () => {
  test("ignores whitespace and comments", () => {
    const compact = onlyExpect("expect(sum(a,b)).toBe(1);");
    const spaced = onlyExpect("expect(\n  sum( a, // first\n    b /* second */ )\n).toBe(1);");
    expect(spaced.argument).toBe(compact.argument);
    expect(compact.argument).toBe("sum(a,b)");
  });

  test("expect.soft(x) and expect(x) give the same argument", () => {
    expect(onlyExpect("expect.soft(x).toBe(1);").argument).toBe(
      onlyExpect("expect(x).toBe(1);").argument,
    );
  });

  test('expect() gives ""', () => {
    expect(onlyExpect("expect().toBe(1);").argument).toBe("");
  });

  test("covers the first argument to the last", () => {
    expect(onlyExpect('expect(a, "message").toBe(1);').argument).toBe('a,"message"');
  });

  test.each([
    { statement: "expect((a), b).toBe(1);", argument: "(a),b" },
    { statement: "expect(a, (b)).toBe(1);", argument: "a,(b)" },
    { statement: "expect(\n  x,\n).toBe(1);", argument: "x" },
    { statement: "expect<number>(x).toBe(1);", argument: "x" },
    { statement: "expect.soft<number>(x).toBe(1);", argument: "x" },
    { statement: "expect</* c */ (a: number) => void>(x).toBe(1);", argument: "x" },
    { statement: "expect(/* c */ x).toBe(1);", argument: "x" },
    { statement: "expect(x /* c */, /* d */).toBe(1);", argument: "x" },
    { statement: "expect(f(a,), [b,]).toBe(1);", argument: "f(a,),[b,]" },
  ])("$statement gives $argument", ({ statement, argument }) => {
    expect(onlyExpect(statement).argument).toBe(argument);
  });

  test("expect(x,) and expect(x) give the same argument", () => {
    expect(onlyExpect("expect(x,).toBe(1);").argument).toBe(
      onlyExpect("expect(x).toBe(1);").argument,
    );
  });
});

describe("matcher", () => {
  test.each([
    { statement: "expect(x).toBe(1);", chain: ["toBe"] },
    { statement: "expect(x).not.toBe(1);", chain: ["not", "toBe"] },
    { statement: "await expect(x).resolves.toEqual(1);", chain: ["resolves", "toEqual"] },
    { statement: "await expect(x).rejects.toThrow();", chain: ["rejects", "toThrow"] },
    { statement: "expect.soft(x).not.toBe(1);", chain: ["not", "toBe"] },
  ])("$statement has the chain $chain", ({ statement, chain }) => {
    const body = statement.startsWith("await") ? `(async () => { ${statement} })();` : statement;
    expect(onlyExpect(body).matcher).toMatchObject({ type: "value", chain });
  });

  test.each([
    "expect(x);",
    "expect(x).toBeTruthy;",
    'expect(x)["toBe"](1);',
    'expect(x).not["toBe"](1);',
    "expect(x)(1);",
  ])("%s has no matcher", (statement) => {
    expect(onlyExpect(statement).matcher).toEqual({ type: "absent" });
  });

  test.each([
    "toMatchSnapshot",
    "toMatchInlineSnapshot",
    "toThrowErrorMatchingSnapshot",
    "toThrowErrorMatchingInlineSnapshot",
    "toMatchFileSnapshot",
  ])("%s is a snapshot matcher", (name) => {
    expect(onlyExpect(`expect(x).${name}("a");`).matcher).toEqual({
      type: "snapshot",
      chain: [name],
    });
  });

  test("a snapshot matcher after .not keeps its chain", () => {
    expect(onlyExpect("expect(x).not.toMatchSnapshot();").matcher).toEqual({
      type: "snapshot",
      chain: ["not", "toMatchSnapshot"],
    });
  });

  test("gives one expected argument per matcher argument, in order", () => {
    expect(expectedOf("expect(x).toHaveBeenCalledWith(1, y, 'a');")).toEqual([
      { type: "literal", canonical: "1", source: "1" },
      { type: "expression", source: "y" },
      { type: "literal", canonical: '"a"', source: "'a'" },
    ]);
  });

  test("a matcher without arguments has no expected arguments", () => {
    expect(expectedOf("expect(x).toBeTruthy();")).toEqual([]);
  });

  test("the source is the original text of the argument", () => {
    const source = "{ a: 1, /* note */\n  b:   'x' }";
    expect(expectedArgument(source)).toMatchObject({ type: "literal", source });
  });
});

describe("literals", () => {
  test.each([
    "'a'",
    '"a"',
    "`a`",
    "1",
    "1.5",
    "-1",
    "true",
    "false",
    "null",
    "undefined",
    "{}",
    "[]",
    '{ a: 1, "b": "x", 3: null }',
    "[1, 'a', true, undefined]",
    "{ a: [1, { b: [-2] }] }",
  ])("%s is a literal", (source) => {
    expect(expectedArgument(source)).toMatchObject({ type: "literal", source });
  });

  test.each([
    "1n",
    "NaN",
    "Infinity",
    "/x/",
    "{ a }",
    "{ ...o }",
    "[, 1]",
    "x as const",
    "x",
    "+1",
    "-x",
    `\`a\${b}\``,
    "[...items]",
    "{ [key]: 1 }",
    "{ a() {} }",
    "{ get a() { return 1; } }",
    "{ 1n: 1 }",
    "{ a: x }",
    "[1, x]",
    "{ __proto__: null }",
  ])("%s is an expression", (source) => {
    expect(expectedArgument(source)).toEqual({ type: "expression", source });
  });

  test.each([
    { name: "string quotes", forms: ["'a'", '"a"', "`a`"] },
    { name: "number notations", forms: ["1", "1.0", "0x1", "1e0"] },
    { name: "negative number notations", forms: ["-1", "-1.0", "-0x1"] },
    { name: "object key order", forms: ["{a:1,b:2}", "{b:2,a:1}"] },
    { name: "numeric and string keys", forms: ["{1:2}", '{"1":2}', "{0x1:2}"] },
    { name: "identifier and string keys", forms: ["{a:1}", '{"a":1}'] },
    { name: "duplicate keys, last wins", forms: ["{a:1,a:2}", "{a:2}"] },
    { name: "nested objects", forms: ["[{a:'x',b:[1]}]", '[ { b: [0x1], a: "x" } ]'] },
  ])("equal canonicals for $name: $forms", ({ forms }) => {
    expect(new Set(forms.map(canonicalOf)).size).toBe(1);
  });

  test.each([
    { name: "string and number", forms: ['"1"', "1"] },
    { name: "string and undefined", forms: ['"undefined"', "undefined"] },
    { name: "string and null", forms: ['"null"', "null"] },
    { name: "string and boolean", forms: ['"true"', "true"] },
    { name: "zero and negative zero", forms: ["0", "-0"] },
    { name: "array order", forms: ["[1,2]", "[2,1]"] },
    { name: "nesting", forms: ["[1,2]", "[[1,2]]", "[[1],2]"] },
    { name: "string that looks like an array", forms: ['"[1]"', "[1]"] },
    { name: "key and value", forms: ['{a:"b"}', '{b:"a"}'] },
    { name: "duplicate keys, first loses", forms: ["{a:1,a:2}", "{a:1}"] },
    { name: "null and undefined", forms: ["null", "undefined", "false", "0", '""'] },
  ])("different canonicals for $name: $forms", ({ forms }) => {
    expect(new Set(forms.map(canonicalOf)).size).toBe(forms.length);
  });
});
