import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type Outcome, run } from "../src/cli/index.js";
import type { AllowedFinding, Finding } from "../src/rules/index.js";
import { commitAll, createWorkspace, git, initRepo } from "./support/git-repo.js";

/** Content by path; `undefined` deletes the file on the branch. */
type Files = Readonly<Record<string, string | undefined>>;

/** Commits `base` on main, then `head` on a branch, and runs testdiff against main. */
function runOn(base: Files, head: Files): Outcome {
  const workspace = createWorkspace();
  initRepo(workspace);
  write(workspace.directory, base);
  commitAll(workspace, "base");
  git(workspace, "switch", "--quiet", "--create", "feature");
  write(workspace.directory, head);
  commitAll(workspace, "head", "--allow-empty");
  return run(["--base", "main"], workspace.directory);
}

function write(directory: string, files: Files): void {
  for (const [path, content] of Object.entries(files)) {
    if (content === undefined) {
      rmSync(join(directory, path));
    } else {
      writeFileSync(join(directory, path), content);
    }
  }
}

function findingsOf(outcome: Outcome): readonly Finding[] {
  if (outcome.type === "tool-error") {
    throw new Error(`unexpected tool error: ${outcome.error.kind}`);
  }
  return outcome.report.findings;
}

function allowedOf(outcome: Outcome): readonly AllowedFinding[] {
  if (outcome.type === "tool-error") {
    throw new Error(`unexpected tool error: ${outcome.error.kind}`);
  }
  return outcome.report.allowed;
}

const baseTest = `it("t", () => {\n  expect(isValid).toBe(true);\n});\n`;

const literalChanged: Finding = {
  kind: "literal-changed",
  path: "a.test.ts",
  line: 3,
  testName: "t",
  matcher: "toBe",
  baseExpected: "true",
  headExpected: "false",
};

test("a new marker allows the finding it covers, so the run is clean", () => {
  const outcome = runOn(
    { "a.test.ts": baseTest },
    {
      "a.test.ts": `it("t", () => {\n  // testdiff-allow: rule inverted\n  expect(isValid).toBe(false);\n});\n`,
    },
  );

  expect(outcome.type).toBe("clean");
  expect(allowedOf(outcome)).toEqual([
    {
      finding: literalChanged,
      reason: "rule inverted",
      source: { type: "marker", path: "a.test.ts", line: 2 },
    },
  ]);
});

test("a new allow file entry allows a deleted test file, so the run is clean", () => {
  const outcome = runOn(
    { "a.test.ts": baseTest },
    { "a.test.ts": undefined, ".testdiff-allow": "a.test.ts Moved to e2e\n" },
  );

  expect(outcome.type).toBe("clean");
  expect(allowedOf(outcome)).toEqual([
    {
      finding: { kind: "file-deleted", path: "a.test.ts" },
      reason: "Moved to e2e",
      source: { type: "allow-file", line: 1 },
    },
  ]);
});

test("a new entry without a reason fails the run even when no test file changed", () => {
  const outcome = runOn({ "notes.txt": "x\n" }, { ".testdiff-allow": "a.test.ts\n" });

  expect(outcome.type).toBe("findings");
  expect(findingsOf(outcome)).toEqual([
    { kind: "allow-missing-reason", path: ".testdiff-allow", line: 1, source: "allow-file" },
  ]);
  expect(allowedOf(outcome)).toEqual([]);
});

test("a new marker without a reason allows nothing and is reported next to the finding", () => {
  const outcome = runOn(
    { "a.test.ts": baseTest },
    { "a.test.ts": `it("t", () => {\n  // testdiff-allow:\n  expect(isValid).toBe(false);\n});\n` },
  );

  expect(outcome.type).toBe("findings");
  expect(findingsOf(outcome)).toEqual([
    { kind: "allow-missing-reason", path: "a.test.ts", line: 2, source: "marker" },
    literalChanged,
  ]);
  expect(allowedOf(outcome)).toEqual([]);
});

test("an entry that already existed at the merge-base allows nothing", () => {
  const outcome = runOn(
    { "a.test.ts": baseTest, ".testdiff-allow": "a.test.ts Moved to e2e\n" },
    { "a.test.ts": undefined },
  );

  expect(outcome.type).toBe("findings");
  expect(findingsOf(outcome)).toEqual([{ kind: "file-deleted", path: "a.test.ts" }]);
  expect(allowedOf(outcome)).toEqual([]);
});

test("without an allow file or markers, allowed is empty and the findings stay", () => {
  const outcome = runOn({ "a.test.ts": baseTest }, { "a.test.ts": undefined });

  expect(outcome.type).toBe("findings");
  expect(findingsOf(outcome)).toEqual([{ kind: "file-deleted", path: "a.test.ts" }]);
  expect(allowedOf(outcome)).toEqual([]);
});

test("an entry allows the first matching deletion in report order", () => {
  const twoTests = `it("x", () => {\n  a();\n});\nit("x", () => {\n  b();\n});\n`;
  const outcome = runOn(
    { "a.test.ts": `${twoTests}it("y", () => {});\n` },
    { "a.test.ts": `it("y", () => {});\n`, ".testdiff-allow": "a.test.ts [x] Merged into y\n" },
  );

  const deleted = (baseLine: number): Finding => ({
    kind: "test-deleted",
    path: "a.test.ts",
    testName: "x",
    basePath: "a.test.ts",
    baseLine,
  });
  expect(allowedOf(outcome)).toEqual([
    { finding: deleted(1), reason: "Merged into y", source: { type: "allow-file", line: 1 } },
  ]);
  expect(findingsOf(outcome)).toEqual([deleted(4)]);
});
