import { describe, expect, test } from "vitest";
import { applyMarkers } from "../src/allow/index.js";
import type { ParsedPair } from "../src/match/index.js";
import { parseTestFile, type TestFile } from "../src/parse/index.js";
import type {
  AllowedFinding,
  AllowMissingReason,
  ExpectCountDecreased,
  LiteralChanged,
  RuleFinding,
  TestDisabled,
} from "../src/rules/index.js";
import type { RepoPath } from "../src/shared/types.js";

const path = "a.test.ts";

function file(source: readonly string[], filePath = path): TestFile {
  const result = parseTestFile(filePath as RepoPath, "head", source.join("\n"));
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.value;
}

const compared = (base: readonly string[], head: readonly string[]): ParsedPair => ({
  state: "compared",
  base: file(base),
  head: file(head),
});

const added = (head: readonly string[]): ParsedPair => ({ state: "added", head: file(head) });

const literal = (line: number, findingPath = path): LiteralChanged => ({
  kind: "literal-changed",
  path: findingPath,
  line,
  testName: "t",
  matcher: "toBe",
  baseExpected: "true",
  headExpected: "false",
});

const fewerExpects = (line: number): ExpectCountDecreased => ({
  kind: "expect-count-decreased",
  path,
  line,
  testName: "t",
  baseCount: 2,
  headCount: 1,
});

const disabled = (line: number, appliedTo: "test" | "describe"): TestDisabled => ({
  kind: "test-disabled",
  path,
  line,
  testName: "t",
  modifier: "skip",
  appliedTo,
});

const allowed = (finding: RuleFinding, reason: string, line: number): AllowedFinding => ({
  finding,
  reason,
  source: { type: "marker", path, line },
});

const missing = (line: number, missingPath = path): AllowMissingReason => ({
  kind: "allow-missing-reason",
  path: missingPath,
  line,
  source: "marker",
});

/** A test whose literal on line 3 changed; the base has no marker. */
const base = [`it("t", () => {`, `  run();`, `  expect(isValid).toBe(true);`, `});`];

describe("the line rule", () => {
  test("an own-line marker on the line above allows the finding", () => {
    const head = [
      `it("t", () => {`,
      `  // testdiff-allow: validation rule inverted`,
      `  expect(isValid).toBe(false);`,
      `});`,
    ];
    const finding = literal(3);
    expect(applyMarkers([finding], [compared(base, head)])).toEqual({
      findings: [],
      allowed: [allowed(finding, "validation rule inverted", 2)],
      missingReasons: [],
    });
  });

  test("a trailing marker on the same line allows the finding", () => {
    const head = [
      `it("t", () => {`,
      `  run();`,
      `  expect(isValid).toBe(false); // testdiff-allow: inverted`,
      `});`,
    ];
    const finding = literal(3);
    expect(applyMarkers([finding], [compared(base, head)]).allowed).toEqual([
      allowed(finding, "inverted", 3),
    ]);
  });

  test("a trailing marker on the line above covers only its own line", () => {
    const head = [
      `it("t", () => {`,
      `  run(); // testdiff-allow: about run`,
      `  expect(isValid).toBe(false);`,
      `});`,
    ];
    expect(applyMarkers([literal(3)], [compared(base, head)]).findings).toEqual([literal(3)]);
  });

  test("a marker two lines above does not cover the finding", () => {
    const head = [
      `it("t", () => {`,
      `  // testdiff-allow: too far`,
      `  run();`,
      `  expect(isValid).toBe(false);`,
      `});`,
    ];
    expect(applyMarkers([literal(4)], [compared(base, head)]).findings).toEqual([literal(4)]);
  });

  test("a marker in another file does not cover the finding", () => {
    const head = [`it("t", () => {`, `  // testdiff-allow: elsewhere`, `  x();`, `});`];
    const other: ParsedPair = { state: "added", head: file(head, "b.test.ts") };
    expect(applyMarkers([literal(3)], [other]).findings).toEqual([literal(3)]);
  });
});

describe("the test rule", () => {
  const head = [
    `// testdiff-allow: rewritten test`,
    `it("t", () => {`,
    `  expect(isValid).toBe(false);`,
    `});`,
    `it("t", () => {`,
    `  expect(other).toBe(false);`,
    `});`,
  ];

  test("a marker above a test covers every finding in that test", () => {
    const findings = [fewerExpects(2), literal(3)];
    expect(applyMarkers(findings, [compared(base, head)])).toEqual({
      findings: [],
      allowed: [
        allowed(fewerExpects(2), "rewritten test", 1),
        allowed(literal(3), "rewritten test", 1),
      ],
      missingReasons: [],
    });
  });

  test("it does not cover a finding in another test with the same name", () => {
    expect(applyMarkers([literal(6)], [compared(base, head)]).findings).toEqual([literal(6)]);
  });

  test("a trailing marker on the test's first line also covers the whole test", () => {
    const trailing = [
      `it("t", () => { // testdiff-allow: whole test`,
      `  expect(a).toBe(1);`,
      `});`,
    ];
    expect(applyMarkers([literal(2)], [compared(base, trailing)]).allowed).toEqual([
      allowed(literal(2), "whole test", 1),
    ]);
  });

  test("a marker by the line rule wins over a marker above the test", () => {
    const both = [
      `// testdiff-allow: outer`,
      `it("t", () => {`,
      `  // testdiff-allow: inner`,
      `  expect(isValid).toBe(false);`,
      `});`,
    ];
    expect(applyMarkers([literal(4)], [compared(base, both)]).allowed).toEqual([
      allowed(literal(4), "inner", 3),
    ]);
  });
});

describe("describe blocks", () => {
  const head = [
    `// testdiff-allow: whole block skipped`,
    `describe.skip("d", () => {`,
    `  it("t", () => {`,
    `    expect(isValid).toBe(false);`,
    `  });`,
    `  it("u", () => {});`,
    `});`,
  ];

  test("a marker above a describe covers the findings on the describe's line", () => {
    const findings = [disabled(2, "describe"), disabled(2, "describe")];
    expect(applyMarkers(findings, [compared(base, head)]).findings).toEqual([]);
  });

  test("it does not cover findings inside the tests of that describe", () => {
    expect(applyMarkers([literal(4)], [compared(base, head)]).findings).toEqual([literal(4)]);
  });

  test("a marker above a test does not cover a test-disabled from its describe", () => {
    const testMarker = [
      `describe.skip("d", () => {`,
      `  // testdiff-allow: only the test`,
      `  it("t", () => {});`,
      `});`,
    ];
    const finding = disabled(1, "describe");
    expect(applyMarkers([finding], [compared(base, testMarker)]).findings).toEqual([finding]);
  });

  test("a marker above a test covers a test-disabled on the test itself", () => {
    const testMarker = [`// testdiff-allow: flaky`, `it.skip("t", () => {});`];
    const finding = disabled(2, "test");
    expect(applyMarkers([finding], [compared(base, testMarker)]).allowed).toEqual([
      allowed(finding, "flaky", 1),
    ]);
  });
});

describe("kinds a marker never covers", () => {
  test("only-added and deletions stay, even with a marker on their line", () => {
    const head = [`// testdiff-allow: focus`, `it.only("t", () => {});`];
    const findings: readonly RuleFinding[] = [
      { kind: "only-added", path, line: 2, target: { type: "test", name: "t" } },
      { kind: "test-deleted", path, testName: "u", basePath: path, baseLine: 2 },
      { kind: "file-deleted", path },
    ];
    expect(applyMarkers(findings, [compared(base, head)])).toEqual({
      findings,
      allowed: [],
      missingReasons: [],
    });
  });
});

describe("new and old markers", () => {
  const withMarker = (reason: string): readonly string[] => [
    `it("t", () => {`,
    `  // testdiff-allow: ${reason}`,
    `  expect(isValid).toBe(true);`,
    `});`,
  ];
  const changed = (reason: string): readonly string[] => [
    `it("t", () => {`,
    `  // testdiff-allow: ${reason}`,
    `  expect(isValid).toBe(false);`,
    `});`,
  ];

  test("a marker that was already there at the base allows nothing", () => {
    const pair = compared(withMarker("inverted"), changed("inverted"));
    expect(applyMarkers([literal(3)], [pair]).findings).toEqual([literal(3)]);
  });

  test("an old marker with an edited reason is new", () => {
    const pair = compared(withMarker("inverted"), changed("inverted on purpose"));
    expect(applyMarkers([literal(3)], [pair]).allowed).toEqual([
      allowed(literal(3), "inverted on purpose", 2),
    ]);
  });

  test("an old marker moved to another line still allows nothing", () => {
    const elsewhere = compared(
      [`x(); // testdiff-allow: inverted`],
      [`it("t", () => {`, `  // testdiff-allow: inverted`, `  expect(isValid).toBe(false);`, `});`],
    );
    expect(applyMarkers([literal(3)], [elsewhere]).findings).toEqual([literal(3)]);
  });

  test("every marker in an added file is new", () => {
    const finding = disabled(2, "test");
    const pair = added([`// testdiff-allow: new file`, `it.skip("t", () => {});`]);
    expect(applyMarkers([finding], [pair]).allowed).toEqual([allowed(finding, "new file", 1)]);
  });

  test("a deleted file has no markers", () => {
    const pair: ParsedPair = { state: "deleted", basePath: path as RepoPath };
    expect(applyMarkers([literal(3)], [pair])).toEqual({
      findings: [literal(3)],
      allowed: [],
      missingReasons: [],
    });
  });
});

describe("missing reasons", () => {
  test("a new marker without a reason allows nothing and is reported", () => {
    const head = [
      `it("t", () => {`,
      `  // testdiff-allow:`,
      `  expect(isValid).toBe(false);`,
      `});`,
    ];
    expect(applyMarkers([literal(3)], [compared(base, head)])).toEqual({
      findings: [literal(3)],
      allowed: [],
      missingReasons: [missing(2)],
    });
  });

  test("it is reported even when it covers nothing, in file order", () => {
    const one = added([`x(); // testdiff-allow:`, `// testdiff-allow:   `]);
    const other: ParsedPair = { state: "added", head: file([`// testdiff-allow:`], "b.test.ts") };
    expect(applyMarkers([], [one, other]).missingReasons).toEqual([
      missing(1),
      missing(2),
      missing(1, "b.test.ts"),
    ]);
  });

  test("an old marker without a reason is not reported again", () => {
    const pair = compared([`// testdiff-allow:`], [`// testdiff-allow:`, `x();`]);
    expect(applyMarkers([], [pair]).missingReasons).toEqual([]);
  });
});

describe("order", () => {
  test("findings that are not allowed keep their order", () => {
    const head = [`it("t", () => {`, `  // testdiff-allow: second`, `  expect(a).toBe(1);`, `});`];
    const findings = [literal(4), literal(3), literal(1)];
    expect(applyMarkers(findings, [compared(base, head)]).findings).toEqual([
      literal(4),
      literal(1),
    ]);
  });
});
