import { describe, expect, test } from "vitest";
import { type AllowEntry, parseAllowFile } from "../src/allow/index.js";

const entry = (fields: Partial<AllowEntry>): AllowEntry => ({
  line: 1,
  text: "",
  path: "",
  testName: undefined,
  reason: undefined,
  ...fields,
});

describe("entries", () => {
  test("a path and a reason", () => {
    const entries: readonly AllowEntry[] = parseAllowFile(
      "src/sum.test.ts Covered by math.test.ts\n",
    );
    expect(entries).toEqual([
      entry({
        text: "src/sum.test.ts Covered by math.test.ts",
        path: "src/sum.test.ts",
        reason: "Covered by math.test.ts",
      }),
    ]);
  });

  test("a path, a test name and a reason", () => {
    expect(parseAllowFile("src/cart.test.ts [cart > applies coupon] Coupons were removed")).toEqual(
      [
        entry({
          text: "src/cart.test.ts [cart > applies coupon] Coupons were removed",
          path: "src/cart.test.ts",
          testName: "cart > applies coupon",
          reason: "Coupons were removed",
        }),
      ],
    );
  });

  test("a path alone has no reason", () => {
    expect(parseAllowFile("a.test.ts")).toEqual([entry({ text: "a.test.ts", path: "a.test.ts" })]);
  });

  test("a path and a test name without a reason", () => {
    expect(parseAllowFile("a.test.ts [t]   ")).toEqual([
      entry({ text: "a.test.ts [t]", path: "a.test.ts", testName: "t" }),
    ]);
  });

  test("the reason keeps its inner spaces", () => {
    expect(parseAllowFile("a.test.ts two  words")).toEqual([
      entry({ text: "a.test.ts two  words", path: "a.test.ts", reason: "two  words" }),
    ]);
  });

  test("the path ends at the first space", () => {
    expect(parseAllowFile("dir with space/a.test.ts why")).toEqual([
      entry({
        text: "dir with space/a.test.ts why",
        path: "dir",
        reason: "with space/a.test.ts why",
      }),
    ]);
  });
});

describe("test names", () => {
  test("a name ends at the first ] that is followed by a space", () => {
    expect(parseAllowFile("a.test.ts [x]y > z] why")).toEqual([
      entry({
        text: "a.test.ts [x]y > z] why",
        path: "a.test.ts",
        testName: "x]y > z",
        reason: "why",
      }),
    ]);
  });

  test("a [ without a closing ] is part of the reason", () => {
    expect(parseAllowFile("a.test.ts [not closed\na.test.ts [t]x")).toEqual([
      entry({ text: "a.test.ts [not closed", path: "a.test.ts", reason: "[not closed" }),
      entry({ line: 2, text: "a.test.ts [t]x", path: "a.test.ts", reason: "[t]x" }),
    ]);
  });

  test("a name must start right after the path and its space", () => {
    expect(parseAllowFile("a.test.ts  [t] why")).toEqual([
      entry({ text: "a.test.ts  [t] why", path: "a.test.ts", reason: "[t] why" }),
    ]);
  });
});

describe("normalising", () => {
  test("lines are numbered from 1, and blank lines are skipped but counted", () => {
    const entries = parseAllowFile("\n\na.test.ts r\n \t \nb.test.ts s\n");
    expect(entries.map(({ line, path }) => [line, path])).toEqual([
      [3, "a.test.ts"],
      [5, "b.test.ts"],
    ]);
  });

  test("a leading byte order mark is removed", () => {
    expect(parseAllowFile("\uFEFFa.test.ts r")).toEqual([
      entry({ text: "a.test.ts r", path: "a.test.ts", reason: "r" }),
    ]);
  });

  test("CRLF line endings and trailing whitespace are removed", () => {
    expect(parseAllowFile("a.test.ts r \t\r\nb.test.ts [t] s\r\n")).toEqual([
      entry({ text: "a.test.ts r", path: "a.test.ts", reason: "r" }),
      entry({ line: 2, text: "b.test.ts [t] s", path: "b.test.ts", testName: "t", reason: "s" }),
    ]);
  });

  test("leading whitespace is kept, so an indented line has an empty path", () => {
    expect(parseAllowFile("  a.test.ts r")).toEqual([
      entry({ text: "  a.test.ts r", path: "", reason: "a.test.ts r" }),
    ]);
  });

  test("an empty file has no entries", () => {
    expect(parseAllowFile("")).toEqual([]);
    expect(parseAllowFile("\n  \n\t\n")).toEqual([]);
  });
});
