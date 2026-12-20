import { describe, expect, test } from "vitest";
import { type Marker, parseTestFile, type TestCase, type TestFile } from "../src/parse/index.js";
import type { RepoPath } from "../src/shared/types.js";

function parseFile(source: string, path = "a.test.ts"): TestFile {
  const result = parseTestFile(path as RepoPath, "head", source);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

const markersOf = (source: string, path?: string): readonly Marker[] =>
  parseFile(source, path).markers;

const testsIn = (file: TestFile): readonly TestCase[] => {
  const collect = (nodes: TestFile["nodes"]): readonly TestCase[] =>
    nodes.flatMap((node) => (node.type === "test" ? [node] : collect(node.children)));
  return collect(file.nodes);
};

const linesOf = (source: string): readonly (readonly [number, number])[] =>
  testsIn(parseFile(source)).map((node) => [node.line, node.endLine] as const);

describe("markers", () => {
  test("an own-line marker with a reason", () => {
    expect(markersOf(`// testdiff-allow: rule inverted\nit("a", () => {});`)).toEqual([
      { line: 1, text: "testdiff-allow: rule inverted", reason: "rule inverted", ownLine: true },
    ]);
  });

  test("a trailing marker", () => {
    expect(markersOf(`it("a", () => {}); // testdiff-allow: why`)).toEqual([
      { line: 1, text: "testdiff-allow: why", reason: "why", ownLine: false },
    ]);
  });

  test("indentation before a marker still counts as its own line", () => {
    const source = `describe("d", () => {\n  \t// testdiff-allow: x\n  it("a", () => {});\n});`;
    expect(markersOf(source)).toEqual([
      { line: 2, text: "testdiff-allow: x", reason: "x", ownLine: true },
    ]);
  });

  test("a block comment before a marker on the same line makes it trailing", () => {
    expect(markersOf(`/* note */ // testdiff-allow: x`)).toEqual([
      { line: 1, text: "testdiff-allow: x", reason: "x", ownLine: false },
    ]);
  });

  test("text and reason are trimmed, and inner spaces are kept", () => {
    expect(markersOf(`//   testdiff-allow:   a  b   `)).toEqual([
      { line: 1, text: "testdiff-allow:   a  b", reason: "a  b", ownLine: true },
    ]);
  });

  test("no space after the slashes is still a marker", () => {
    expect(markersOf(`//testdiff-allow: a`)).toEqual([
      { line: 1, text: "testdiff-allow: a", reason: "a", ownLine: true },
    ]);
  });

  test.each([{ comment: "// testdiff-allow:" }, { comment: "// testdiff-allow:    " }])(
    "$comment has no reason",
    ({ comment }) => {
      const [marker, ...others] = markersOf(comment);
      expect(others).toEqual([]);
      expect(marker?.text).toBe("testdiff-allow:");
      expect(marker?.reason).toBeUndefined();
    },
  );

  test.each([
    { name: "a block comment", source: `/* testdiff-allow: a */` },
    { name: "a marker without a colon", source: `// testdiff-allow a` },
    { name: "an upper-case marker", source: `// TESTDIFF-ALLOW: a` },
    { name: "a marker that does not start the comment", source: `// note: testdiff-allow: a` },
    { name: "a string", source: `const s = "// testdiff-allow: a";` },
    { name: "a template literal", source: "const s = `\n// testdiff-allow: a\n`;" },
  ])("$name is not a marker", ({ source }) => {
    expect(markersOf(source)).toEqual([]);
  });

  test("a block comment in JSX is not a marker", () => {
    const source = `it("a", () => { const x = <b>{/* testdiff-allow: a */}</b>; });`;
    expect(markersOf(source, "a.test.tsx")).toEqual([]);
  });

  test("markers anywhere in the file, in source order", () => {
    const source = [
      `// testdiff-allow: first`,
      `describe("d", () => {`,
      `  it("a", () => {`,
      `    expect(1).toBe(1); // testdiff-allow: second`,
      `  });`,
      `});`,
      `// testdiff-allow:`,
    ].join("\n");
    expect(markersOf(source).map(({ line, reason }) => [line, reason])).toEqual([
      [1, "first"],
      [4, "second"],
      [7, undefined],
    ]);
  });

  test("lines are counted across CRLF line endings", () => {
    expect(markersOf(`it("a", () => {});\r\n// testdiff-allow: a\r\n`)).toEqual([
      { line: 2, text: "testdiff-allow: a", reason: "a", ownLine: true },
    ]);
  });

  test("a file without markers has an empty list", () => {
    expect(markersOf(`it("a", () => {}); // plain comment`)).toEqual([]);
  });

  test("markers are read in a .js file", () => {
    expect(markersOf(`// testdiff-allow: a\nit("a", () => {});`, "a.test.js")).toHaveLength(1);
  });
});

describe("endLine", () => {
  test("a test on one line ends on its start line", () => {
    expect(linesOf(`it("a", () => {});`)).toEqual([[1, 1]]);
  });

  test("a test ends on the line of its closing parenthesis", () => {
    expect(linesOf(`\nit("a", () => {\n  run();\n});`)).toEqual([[2, 4]]);
  });

  test("a timeout after the callback is part of the test", () => {
    expect(linesOf(`it("a", () => {\n  run();\n},\n1000);`)).toEqual([[1, 4]]);
  });

  test("an each test ends with its second call", () => {
    expect(linesOf(`it.each([\n  1,\n])("a %i", (n) => {\n  run(n);\n});`)).toEqual([[1, 5]]);
  });

  test("a test without a callback ends on its start line", () => {
    expect(linesOf(`it.todo("a");`)).toEqual([[1, 1]]);
  });

  test("tests inside a describe have their own spans", () => {
    const source = [
      `describe("d", () => {`,
      `  it("a", () => {`,
      `    run();`,
      `  });`,
      `  it("b", () => {});`,
      `});`,
    ].join("\n");
    expect(linesOf(source)).toEqual([
      [2, 4],
      [5, 5],
    ]);
  });
});
