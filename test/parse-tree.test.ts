import { describe, expect, test } from "vitest";
import { parseTestFile, type TestNode } from "../src/parse/index.js";
import type { RepoPath } from "../src/shared/types.js";

const parse = (source: string, path = "a.test.ts", side: "base" | "head" = "head") =>
  parseTestFile(path as RepoPath, side, source);

function parseNodes(source: string, path?: string): readonly TestNode[] {
  const result = parse(source, path);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value.nodes;
}

function parseOne(source: string): TestNode {
  const [node, ...others] = parseNodes(source);
  expect(others).toEqual([]);
  if (node === undefined) {
    throw new Error("no test or describe found");
  }
  return node;
}

function bodyOf(source: string) {
  const node = parseOne(source);
  if (node.type !== "test") {
    throw new Error("expected a test");
  }
  return node.body;
}

/** Titles as nested lists: a describe is `[title, children]`. */
type Outline = string | readonly [string, readonly Outline[]];

const outline = (nodes: readonly TestNode[]): readonly Outline[] =>
  nodes.map((node) => (node.type === "test" ? node.title : [node.title, outline(node.children)]));

describe("base names and modifiers", () => {
  test.each([
    { name: "it", type: "test", modifiers: [] },
    { name: "test", type: "test", modifiers: [] },
    { name: "describe", type: "describe", modifiers: [] },
    { name: "xit", type: "test", modifiers: [{ name: "skip", line: 2 }] },
    { name: "xtest", type: "test", modifiers: [{ name: "skip", line: 2 }] },
    { name: "xdescribe", type: "describe", modifiers: [{ name: "skip", line: 2 }] },
    { name: "fit", type: "test", modifiers: [{ name: "only", line: 2 }] },
    { name: "fdescribe", type: "describe", modifiers: [{ name: "only", line: 2 }] },
  ])("$name is a $type with its alias modifier", ({ name, type, modifiers }) => {
    expect(parseOne(`\n${name}("a", () => {});`)).toMatchObject({
      type,
      title: "a",
      line: 2,
      modifiers,
    });
  });

  test.each([
    { chain: "it.skip", names: ["skip"] },
    { chain: "it.only", names: ["only"] },
    { chain: "it.todo", names: ["todo"] },
    { chain: "describe.skip", names: ["skip"] },
    { chain: "it.concurrent.skip", names: ["skip"] },
    { chain: "it.skip.concurrent", names: ["skip"] },
    { chain: "describe.sequential.only", names: ["only"] },
    { chain: "it.only.fails", names: ["only"] },
    { chain: "it.todo.concurrent", names: ["todo"] },
    { chain: "it.only.skip", names: ["only", "skip"] },
    { chain: "it.concurrent.sequential.fails", names: [] },
  ])("$chain has modifiers $names", ({ chain, names }) => {
    expect(parseOne(`${chain}("a", () => {});`).modifiers.map(({ name }) => name)).toEqual(names);
  });

  test("a modifier has the line of its identifier, a test the line of its call", () => {
    expect(parseOne(`\nit\n  .concurrent\n  .skip("a", () => {});`)).toMatchObject({
      line: 2,
      modifiers: [{ name: "skip", line: 4 }],
    });
  });

  test.each(["it", "describe"])(
    "{ skip: true } on %s is a skip modifier on the property line",
    (name) => {
      const source = `${name}("a", {\n  timeout: 10,\n  skip: true,\n}, () => {});`;
      expect(parseOne(source)).toMatchObject({ line: 1, modifiers: [{ name: "skip", line: 3 }] });
    },
  );

  test("a quoted skip option counts, skip: false and options other than skip, only and todo do not", () => {
    expect(parseOne(`it("a", { "skip": true }, () => {});`).modifiers).toHaveLength(1);
    expect(parseOne(`it("a", { skip: false, retry: 2 }, () => {});`).modifiers).toEqual([]);
  });

  describe.each(["it", "describe"])("options on %s", (name) => {
    const modifiersOf = (call: string) => parseOne(`${call}, () => {});`).modifiers;

    test.each(["only", "todo"])("{ %s: true } is a modifier on the property line", (option) => {
      expect(modifiersOf(`${name}("a", {\n  timeout: 10,\n  ${option}: true,\n}`)).toEqual([
        { name: option, line: 3 },
      ]);
    });

    test("{ skip: true, only: true } gives both in source order", () => {
      expect(modifiersOf(`${name}("a", {\n  skip: true,\n  only: true,\n}`)).toEqual([
        { name: "skip", line: 2 },
        { name: "only", line: 3 },
      ]);
    });

    test("a chain modifier comes before an option modifier", () => {
      expect(
        modifiersOf(`${name}.skip("a", { only: true }`).map((modifier) => modifier.name),
      ).toEqual(["skip", "only"]);
    });

    test.each(["{ only: false }", "{ only: 1 }"])("%s is not a modifier", (options) => {
      expect(modifiersOf(`${name}("a", ${options}`)).toEqual([]);
    });

    test("a quoted todo option counts", () => {
      expect(modifiersOf(`${name}("a", { "todo": true }`)).toEqual([{ name: "todo", line: 1 }]);
    });
  });

  test.each(["it();", "test.skip();", "regex.test('a');", "other('a', () => {});"])(
    "%s is not a test",
    (source) => {
      expect(parseNodes(source)).toEqual([]);
    },
  );
});

describe("curried forms", () => {
  test.each([
    { form: "it.each([1, 2])", names: [] },
    { form: `it.each\`a | b\n\${1} | \${2}\``, names: [] },
    { form: "it.skip.each([1, 2])", names: ["skip"] },
    { form: `it.skip.each\`a\n\${1}\``, names: ["skip"] },
    { form: "xit.each([1, 2])", names: ["skip"] },
    { form: "test.for([1, 2])", names: [] },
    { form: "it.skip.for([1])", names: ["skip"] },
    { form: "it.skipIf(slow)", names: [] },
    { form: "it.runIf(slow)", names: [] },
    { form: "it.only.runIf(slow)", names: ["only"] },
  ])("$form is exactly one test with modifiers $names", ({ form, names }) => {
    const node = parseOne(`${form}("a", () => { run(); });`);
    expect(node).toMatchObject({ type: "test", title: "a", body: { fingerprint: "{run();}" } });
    expect(node.modifiers.map(({ name }) => name)).toEqual(names);
  });

  test.each([
    "describe.each([1, 2])",
    `describe.each\`a\n\${1}\``,
    "describe.skipIf(slow)",
    "describe.runIf(slow)",
  ])("%s is one describe with its children", (form) => {
    expect(outline(parseNodes(`${form}("a", () => { it("b", () => {}); });`))).toEqual([
      ["a", ["b"]],
    ]);
  });

  test.each([
    "const myTest = test.extend({ a: 1 });",
    "test.beforeEach(() => {});",
    "test.afterEach(() => {});",
    "test.scoped({ a: 1 });",
    `it.each.skip([1])("a", () => {});`,
    `it.skipIf(slow).each([1])("a", () => {});`,
    "test.for([1, 2]);",
  ])("%s produces no nodes", (source) => {
    expect(parseNodes(source)).toEqual([]);
  });

  test("failing and shuffle are allowed in a chain", () => {
    expect(parseOne(`it.failing("a", () => {});`).type).toBe("test");
    expect(parseOne(`describe.shuffle.skip("a", () => {});`).modifiers).toHaveLength(1);
  });

  test("an inner curried call alone is not a test", () => {
    expect(parseNodes("const run = it.each([1]); it.skipIf(slow); it.runIf(slow);")).toEqual([]);
  });
});

describe("titles", () => {
  test.each([
    { name: "double quotes", title: `"a  b"` },
    { name: "single quotes", title: `'a  b'` },
    { name: "a template without expressions", title: "`a  b`" },
  ])("a literal title in $name gives its value", ({ title }) => {
    expect(parseOne(`it(${title}, () => {});`).title).toBe("a  b");
  });

  test("a computed title ignores whitespace and comments", () => {
    const spaced = parseOne(`it(/* 1 */ prefix + // 2\n  "a b" /* 3 */, () => {});`);
    expect(spaced.title).toBe(`prefix+"a b"`);
    expect(parseOne(`it(prefix+"a b", () => {});`).title).toBe(spaced.title);
  });

  test("a template title with expressions gives its source", () => {
    expect(parseOne(`it(\`a \${ /* x */ name } b\`, () => {});`).title).toBe(`\`a \${name} b\``);
  });
});

describe("bodies", () => {
  test.each([
    `it.todo("a");`,
    `it("a", { skip: true });`,
    `it("a", 5000);`,
    `it("a", { skip: true }, 5000);`,
  ])("%s has an absent body", (source) => {
    expect(bodyOf(source)).toEqual({ type: "absent" });
  });

  test.each([
    { source: `it("a", () => { run(); });`, fingerprint: "{run();}" },
    { source: `it("a", function () { run(); }, 5000);`, fingerprint: "{run();}" },
    { source: `it("a", { retry: 2 }, async () => { run(); });`, fingerprint: "{run();}" },
    { source: `it("a", () => run( 1 ));`, fingerprint: "run(1)" },
    { source: `it("a", helper, () => { run(); });`, fingerprint: "{run();}" },
    { source: `it("a", { retry: 2 }, callback);`, fingerprint: "callback" },
    { source: `it("a", wrap( run ), 5000);`, fingerprint: "wrap(run)" },
  ])("$source has fingerprint $fingerprint", ({ source, fingerprint }) => {
    expect(bodyOf(source)).toEqual({ type: "present", fingerprint, expects: [] });
  });

  test("fingerprints are equal when only whitespace or comments differ", () => {
    const compact = bodyOf(`it("a", () => {const x=1;run(x)});`);
    const spaced = bodyOf(`it("a", () => {
      // sets x
      const x = 1; /* then */
      run( x ) // done
    });`);
    expect(spaced).toEqual(compact);
  });

  test("fingerprints differ when whitespace inside a string differs", () => {
    expect(bodyOf(`it("a", () => run("x y"));`)).not.toEqual(bodyOf(`it("a", () => run("xy"));`));
  });
});

describe("tree", () => {
  test("describes nest, and nodes keep source order", () => {
    const source = `
      it("first", () => {});
      describe("outer", () => {
        it("a", () => {});
        describe("inner", () => { it("b", () => {}); });
        it("c", () => {});
      });
      it("last", () => {});`;
    expect(outline(parseNodes(source))).toEqual([
      "first",
      ["outer", ["a", ["inner", ["b"]], "c"]],
      "last",
    ]);
  });

  test("tests in loops, ifs and nested functions belong to the enclosing describe", () => {
    const source = `
      describe("outer", () => {
        for (const n of [1, 2]) { it("loop", () => {}); }
        if (slow) { it("if", () => {}); }
        function add() { it("function", () => {}); }
      });
      if (slow) { it("top", () => {}); }`;
    expect(outline(parseNodes(source))).toEqual([["outer", ["loop", "if", "function"]], "top"]);
  });

  test("calls inside a test callback are ignored", () => {
    const source = `it("a", () => {
      it("b", () => {});
      describe("c", () => { it("d", () => {}); });
    });`;
    expect(outline(parseNodes(source))).toEqual(["a"]);
  });

  test("a describe without an inline callback has no children", () => {
    expect(parseOne(`describe("a", suite);`)).toMatchObject({ type: "describe", children: [] });
  });

  test(".skip and it( inside comments and strings are ignored", () => {
    const source = `
      // it.skip("comment", () => {});
      /* describe.skip("block", () => { it("x"); }); */
      const text = 'it.skip("string", () => {})' + \`it("template")\`;
      it("a .skip", /* .skip */ () => { run("it.skip("); });`;
    expect(parseNodes(source)).toMatchObject([{ title: "a .skip", modifiers: [] }]);
  });
});

describe("languages", () => {
  test.each([
    { path: "a.test.ts", source: `const x = <User>y; it("a", (): void => {});` },
    { path: "a.test.mts", source: `const x: number = await y; it("a", () => {});` },
    { path: "a.test.cts", source: `const x: number = require("x"); it("a", () => {});` },
    { path: "import.test.cts", source: `import { it } from "vitest"; it("a", () => {});` },
    { path: "a.test.tsx", source: `const x: Node = <b>hi</b>; it("a", () => {});` },
    { path: "a.test.js", source: `const x = <b>hi</b>; it("a", () => {});` },
    { path: "a.test.jsx", source: `import x from "x"; it("a", () => { <b />; });` },
    { path: "a.test.mjs", source: `const x = await y; it("a", () => {});` },
    { path: "a.test.cjs", source: `if (slow) return; it("a", () => {});` },
  ])("$path parses", ({ path, source }) => {
    expect(outline(parseNodes(source, path))).toEqual(["a"]);
  });
});

describe("decorators", () => {
  test.each([
    { name: "a class decorator", source: "@dec class A {}" },
    { name: "a method decorator", source: "class A { @dec m() {} }" },
    { name: "a parameter decorator", source: "class A { constructor(@Inject(X) x: X) {} }" },
    { name: "@dec export class", source: "@dec export class A {}" },
    { name: "export @dec class", source: "export @dec class A {}" },
    { name: "accessor without a decorator", source: "class A { accessor x = 1 }" },
    { name: "accessor with a decorator", source: "class A { @dec accessor x = 1 }" },
  ])("$name parses in a .ts file", ({ source }) => {
    expect(outline(parseNodes(`${source}\nit("x", () => {});`))).toEqual(["x"]);
  });

  test("a class decorator parses in a .tsx file", () => {
    const source = `@dec class A { render() { return <b />; } }\nit("x", () => {});`;
    expect(outline(parseNodes(source, "a.test.tsx"))).toEqual(["x"]);
  });

  test("a syntax error after a standard decorator has the line of the broken line", () => {
    expect(parse("export @dec class A {}\nconst = 1;")).toMatchObject({
      ok: false,
      error: { line: 2, message: expect.stringContaining("Unexpected token (2:6)") },
    });
  });

  test("a syntax error after a parameter decorator has the line of the broken line", () => {
    const source = "class A { constructor(@Inject(X) x: X) {} }\n\nconst = 1;";
    expect(parse(source)).toMatchObject({ ok: false, error: { line: 3 } });
  });

  test("of two errors on one line, the later column wins", () => {
    const source = "export @dec class A { constructor(@Inject(X) x: X) {} }";
    expect(parse(source)).toMatchObject({
      ok: false,
      error: { line: 1, message: expect.stringContaining("(1:34)") },
    });
  });
});

describe("parse failures", () => {
  test.each(["base", "head"] as const)("a syntax error on the %s side has its line", (side) => {
    expect(parse(`it("a", () => {});\n\nconst = 1;`, "src/a.test.ts", side)).toEqual({
      ok: false,
      error: {
        kind: "parse-failure",
        path: "src/a.test.ts",
        side,
        line: 3,
        message: expect.stringContaining("Unexpected token"),
      },
    });
  });
});
