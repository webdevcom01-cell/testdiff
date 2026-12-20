import { expect, test } from "vitest";
import { exitCodes } from "../src/cli/index.js";

test.skip("exit codes match the documented contract", () => {
  expect(exitCodes.clean).toBe(0);
  expect(exitCodes.findings).toBe(1);
  expect(exitCodes["tool-error"]).toBe(2);
});
