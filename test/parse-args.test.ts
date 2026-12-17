import { expect, test } from "vitest";
import { parseArgs } from "../src/cli/index.js";

test("the base ref defaults to main", () => {
  expect(parseArgs([])).toEqual({ ok: true, value: { baseRef: "main" } });
});

test("--base sets the base ref", () => {
  expect(parseArgs(["--base", "develop"])).toEqual({ ok: true, value: { baseRef: "develop" } });
});

test.each([
  { name: "an unknown argument", args: ["--verbose"], argument: "--verbose" },
  { name: "a positional argument", args: ["develop"], argument: "develop" },
  { name: "an argument after --base", args: ["--base", "develop", "extra"], argument: "extra" },
  { name: "--base without a value", args: ["--base"], argument: "--base" },
  { name: "--base twice", args: ["--base", "a", "--base", "b"], argument: "--base" },
  { name: "--base=x", args: ["--base=x"], argument: "--base=x" },
])("$name is a usage error", ({ args, argument }) => {
  expect(parseArgs(args)).toEqual({ ok: false, error: { kind: "usage-error", argument } });
});
