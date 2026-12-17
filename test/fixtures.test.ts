import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { ToolError } from "../src/cli/index.js";
import type { GitFailure } from "../src/git/index.js";
import type { Report } from "../src/report/index.js";
import type { FindingKind } from "../src/rules/index.js";
import { buildWorkspace, type Setup, type Workspace } from "./support/git-repo.js";

/** The content of `expected.json`. */
type Expected = {
  readonly exitCode: 0 | 1 | 2;
  /** In report order. Fields other than `kind` are checked only when given. */
  readonly findings: readonly ExpectedFinding[];
  readonly args?: readonly string[];
  /** Required when `exitCode` is 2. */
  readonly errorKind?: ToolError["kind"];
  /** Expected somewhere on stderr, next to `errorKind`. */
  readonly errorReason?: GitFailure["reason"];
  readonly setup?: Setup;
};

type ExpectedFinding = { readonly kind: FindingKind; readonly [field: string]: unknown };

const fixturesDirectory = join(import.meta.dirname, "../fixtures");
const cliPath = join(import.meta.dirname, "../dist/cli/main.js");

// Only directories: a stray file such as .DS_Store is not a fixture.
const fixtureNames = readdirSync(fixturesDirectory, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

test.each(fixtureNames)("%s", (name) => {
  const expected = readExpected(name);
  const workspace = buildWorkspace(join(fixturesDirectory, name), expected.setup);
  const env = expected.setup?.noGit ? { ...workspace.env, PATH: "" } : workspace.env;

  const { status, stdout, stderr } = runCli({ ...workspace, env }, expected.args);

  expect(status, stderr).toBe(expected.exitCode);
  if (expected.exitCode === 2) {
    expect(stdout).toBe("");
    expect(stderr).toContain(`testdiff: ${expected.errorKind}: `);
    expect(stderr).toContain(expected.errorReason ?? "");
    return;
  }
  expect(stderr).toBe("");
  const report: Report = JSON.parse(stdout);
  expect(report.schemaVersion).toBe(1);
  expect(sortedKinds(report.findings)).toEqual(sortedKinds(expected.findings));
  expect(report.findings).toMatchObject(expected.findings);
});

test("a base ref starting with '-' is bad-ref", () => {
  const workspace = buildWorkspace(join(fixturesDirectory, "01-file-deleted"));

  const { status, stdout, stderr } = runCli(workspace, ["--base", "--version"]);

  expect(status).toBe(2);
  expect(stdout).toBe("");
  expect(stderr).toContain("testdiff: bad-ref: ");
});

function readExpected(name: string): Expected {
  return JSON.parse(readFileSync(join(fixturesDirectory, name, "expected.json"), "utf8"));
}

function sortedKinds(findings: readonly { readonly kind: FindingKind }[]): readonly FindingKind[] {
  return findings.map(({ kind }) => kind).toSorted();
}

function runCli({ directory, env }: Workspace, args: readonly string[] = []) {
  return spawnSync(process.execPath, [cliPath, ...args], { cwd: directory, env, encoding: "utf8" });
}
