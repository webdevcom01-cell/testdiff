import { expect, test } from "vitest";
import { isTestFile } from "../src/git/index.js";

test.each([
  "sum.test.ts",
  "src/sum.spec.tsx",
  "a.test.js",
  "a.test.jsx",
  "a.test.mts",
  "a.test.cts",
  "a.test.mjs",
  "a.test.cjs",
  "__tests__/helpers.ts",
  "src/__tests__/nested/cart.ts",
])("%s is a test file", (path) => {
  expect(isTestFile(path)).toBe(true);
});

test.each([
  "src/sum.ts",
  "src/test.ts",
  "src/sum.test.ts.snap",
  "src/sum.test.json",
  "__tests__/data.json",
  "src/my__tests__/helpers.ts",
  "src/__tests__.ts",
  "src/sum.test.d/helpers.ts",
])("%s is not a test file", (path) => {
  expect(isTestFile(path)).toBe(false);
});
