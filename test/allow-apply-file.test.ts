import { describe, expect, test } from "vitest";
import { applyAllowFile } from "../src/allow/index.js";
import type {
  AllowedFinding,
  AllowMissingReason,
  FileDeleted,
  LiteralChanged,
  RuleFinding,
  TestDeleted,
} from "../src/rules/index.js";

const fileDeleted = (path: string): FileDeleted => ({ kind: "file-deleted", path });

const testDeleted = (
  path: string,
  testName: string,
  baseLine = 1,
  basePath = path,
): TestDeleted => ({
  kind: "test-deleted",
  path,
  testName,
  basePath,
  baseLine,
});

const literalChanged: LiteralChanged = {
  kind: "literal-changed",
  path: "a.test.ts",
  line: 3,
  testName: "t",
  matcher: "toBe",
  baseExpected: "true",
  headExpected: "false",
};

const allowed = (finding: RuleFinding, reason: string, line: number): AllowedFinding => ({
  finding,
  reason,
  source: { type: "allow-file", line },
});

const missing = (line: number): AllowMissingReason => ({
  kind: "allow-missing-reason",
  path: ".testdiff-allow",
  line,
  source: "allow-file",
});

describe("which findings an entry covers", () => {
  test("a path entry allows the deletion of that file", () => {
    const finding = fileDeleted("sum.test.ts");
    expect(applyAllowFile([finding], undefined, "sum.test.ts Covered by math.test.ts\n")).toEqual({
      findings: [],
      allowed: [allowed(finding, "Covered by math.test.ts", 1)],
      missingReasons: [],
    });
  });

  test("an entry with a test name allows the deletion of that test", () => {
    const finding = testDeleted("cart.test.ts", "cart > applies coupon");
    const head = "cart.test.ts [cart > applies coupon] Coupons were removed";
    expect(applyAllowFile([finding], undefined, head)).toEqual({
      findings: [],
      allowed: [allowed(finding, "Coupons were removed", 1)],
      missingReasons: [],
    });
  });

  test("a path entry does not allow a test deletion, and a named entry not a file deletion", () => {
    const findings = [testDeleted("a.test.ts", "t"), fileDeleted("b.test.ts")];
    const head = "a.test.ts Path only\nb.test.ts [t] With a name\n";
    expect(applyAllowFile(findings, undefined, head)).toEqual({
      findings,
      allowed: [],
      missingReasons: [],
    });
  });

  test("path and test name must match exactly", () => {
    const findings = [testDeleted("a.test.ts", "t"), fileDeleted("b.test.ts")];
    const head = "a.test.ts [T] Wrong case\n./b.test.ts Leading dot\nB.test.ts Wrong case\n";
    expect(applyAllowFile(findings, undefined, head).findings).toEqual(findings);
  });

  test("an entry never allows a finding that is not a deletion", () => {
    const head = "a.test.ts [t] Not a deletion\na.test.ts Not a deletion either\n";
    expect(applyAllowFile([literalChanged], undefined, head).findings).toEqual([literalChanged]);
  });

  test("in a renamed file, the entry uses the path at HEAD, not the base path", () => {
    const finding = testDeleted("new.test.ts", "t", 4, "old.test.ts");
    expect(applyAllowFile([finding], undefined, "old.test.ts [t] Base path").findings).toEqual([
      finding,
    ]);
    expect(applyAllowFile([finding], undefined, "new.test.ts [t] Head path").allowed).toEqual([
      allowed(finding, "Head path", 1),
    ]);
  });
});

describe("new and old entries", () => {
  test("an entry that was already there at the base allows nothing", () => {
    const finding = fileDeleted("sum.test.ts");
    const file = "sum.test.ts Covered by math.test.ts\n";
    expect(applyAllowFile([finding], file, file).findings).toEqual([finding]);
  });

  test("an old entry moved to another line still allows nothing", () => {
    const finding = fileDeleted("sum.test.ts");
    const base = "sum.test.ts Covered by math.test.ts\n";
    const head = "other.test.ts Something else\n\nsum.test.ts Covered by math.test.ts\n";
    expect(applyAllowFile([finding], base, head).findings).toEqual([finding]);
  });

  test("an old entry with an edited reason is new", () => {
    const finding = fileDeleted("sum.test.ts");
    const base = "sum.test.ts Covered by math.test.ts\n";
    const head = "sum.test.ts Covered by total.test.ts\n";
    expect(applyAllowFile([finding], base, head).allowed).toEqual([
      allowed(finding, "Covered by total.test.ts", 1),
    ]);
  });

  test("only trailing whitespace differs, so the entry is old", () => {
    const finding = fileDeleted("sum.test.ts");
    const base = "sum.test.ts Covered\n";
    const head = "sum.test.ts Covered   \r\n";
    expect(applyAllowFile([finding], base, head).findings).toEqual([finding]);
  });

  test("without an allow file at HEAD nothing is allowed", () => {
    const findings = [fileDeleted("sum.test.ts")];
    expect(applyAllowFile(findings, "sum.test.ts Old\n", undefined)).toEqual({
      findings,
      allowed: [],
      missingReasons: [],
    });
  });

  test("a blank line and an entry that matches no deletion change nothing", () => {
    const findings = [literalChanged];
    expect(applyAllowFile(findings, "", "\nnothing.test.ts No such deletion\n")).toEqual({
      findings,
      allowed: [],
      missingReasons: [],
    });
  });
});

describe("missing reasons", () => {
  test("a new entry without a reason allows nothing and is reported", () => {
    const finding = fileDeleted("sum.test.ts");
    expect(applyAllowFile([finding], undefined, "\nsum.test.ts\n")).toEqual({
      findings: [finding],
      allowed: [],
      missingReasons: [missing(2)],
    });
  });

  test("a new entry with a test name but no reason is reported", () => {
    const finding = testDeleted("a.test.ts", "t");
    expect(applyAllowFile([finding], undefined, "a.test.ts [t]")).toEqual({
      findings: [finding],
      allowed: [],
      missingReasons: [missing(1)],
    });
  });

  test("a new entry without a reason is reported even when it matches nothing", () => {
    expect(applyAllowFile([], undefined, "nothing.test.ts\n").missingReasons).toEqual([missing(1)]);
  });

  test("an old entry without a reason is not reported again", () => {
    expect(applyAllowFile([], "a.test.ts\n", "a.test.ts\n").missingReasons).toEqual([]);
  });
});

describe("one deletion per entry", () => {
  test("one entry allows only the first of two deletions with the same name", () => {
    const first = testDeleted("a.test.ts", "t", 2);
    const second = testDeleted("a.test.ts", "t", 7);
    expect(applyAllowFile([first, second], undefined, "a.test.ts [t] Once")).toEqual({
      findings: [second],
      allowed: [allowed(first, "Once", 1)],
      missingReasons: [],
    });
  });

  test("two identical new entries allow two deletions", () => {
    const first = testDeleted("a.test.ts", "t", 2);
    const second = testDeleted("a.test.ts", "t", 7);
    const head = "a.test.ts [t] Twice\na.test.ts [t] Twice\n";
    expect(applyAllowFile([first, second], undefined, head)).toEqual({
      findings: [],
      allowed: [allowed(first, "Twice", 1), allowed(second, "Twice", 2)],
      missingReasons: [],
    });
  });

  test("findings that are not allowed keep their order", () => {
    const findings = [fileDeleted("c.test.ts"), fileDeleted("a.test.ts"), fileDeleted("b.test.ts")];
    expect(applyAllowFile(findings, undefined, "a.test.ts Gone").findings).toEqual([
      fileDeleted("c.test.ts"),
      fileDeleted("b.test.ts"),
    ]);
  });
});
