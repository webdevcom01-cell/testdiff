import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { ToolError } from "../src/cli/index.js";
import type { GitFailure } from "../src/git/index.js";
import type { Report } from "../src/report/index.js";
import type { AllowedFinding, FindingKind } from "../src/rules/index.js";
import { buildWorkspace, git, type Setup, type Workspace } from "./support/git-repo.js";

/** The content of `expected.json`. */
type Expected = {
  readonly exitCode: 0 | 1 | 2;
  /** In report order. Fields other than `kind` are checked only when given. */
  readonly findings: readonly ExpectedFinding[];
  /** In report order and compared exactly. When not given, `allowed` must be empty. */
  readonly allowed?: readonly AllowedFinding[];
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

// Only visible directories: a stray file such as .DS_Store, or a hidden directory such as the
// .claude/ that Claude Code can create, is not a fixture.
const fixtureNames = readdirSync(fixturesDirectory, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
  .map((entry) => entry.name);

// Step 5g2 adds 15-23.
const fixtureNumbers = [...numbersFrom(1, 14), ...numbersFrom(24, 49)];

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
  expect(report.allowed).toEqual(expected.allowed ?? []);
});

test("a base ref starting with '-' is bad-ref", () => {
  const workspace = buildWorkspace(join(fixturesDirectory, "01-file-deleted"));

  const { status, stdout, stderr } = runCli(workspace, ["--base", "--version"]);

  expect(status).toBe(2);
  expect(stdout).toBe("");
  expect(stderr).toContain("testdiff: bad-ref: ");
});

test("the base ref defaults to main and can be overridden", () => {
  const workspace = buildWorkspace(join(fixturesDirectory, "06-test-removed"));
  git(workspace, "branch", "develop");

  const byDefault = runCli(workspace);
  const overridden = runCli(workspace, ["--base", "develop"]);

  expect(byDefault.status, byDefault.stderr).toBe(1);
  const defaultReport: Report = JSON.parse(byDefault.stdout);
  expect(defaultReport.base.ref).toBe("main");
  expect(defaultReport.findings).toMatchObject(readExpected("06-test-removed").findings);
  expect(overridden.status, overridden.stderr).toBe(0);
  const overriddenReport: Report = JSON.parse(overridden.stdout);
  expect(overriddenReport.base.ref).toBe("develop");
  expect(overriddenReport.findings).toEqual([]);
});

test("the report header holds the full merge-base and HEAD hashes", () => {
  const workspace = buildWorkspace(join(fixturesDirectory, "06-test-removed"));

  const report: Report = JSON.parse(runCli(workspace).stdout);

  expect(report.base.mergeBase).toBe(git(workspace, "merge-base", "main", "HEAD").trimEnd());
  expect(report.head.commit).toBe(git(workspace, "rev-parse", "HEAD").trimEnd());
});

test("an uncaught exception exits 2 with empty stdout and an unexpected-error message", () => {
  const workspace = buildWorkspace(join(fixturesDirectory, "03-expect-removed"));
  // Delete the head blob of the compared file, so reading it fails inside the CLI.
  const blob = git(workspace, "rev-parse", "HEAD:cart.test.ts").trimEnd();
  rmSync(join(workspace.directory, ".git", "objects", blob.slice(0, 2), blob.slice(2)));

  const { status, stdout, stderr } = runCli(workspace);

  expect(status).toBe(2);
  expect(stdout).toBe("");
  expect(stderr).toContain("testdiff: unexpected error: ");
});

test("the fixture set is exactly the listed fixtures", () => {
  const numbers = fixtureNames.map((name) => Number.parseInt(name, 10)).toSorted((a, b) => a - b);

  expect(numbers).toEqual(fixtureNumbers);
});

function readExpected(name: string): Expected {
  return JSON.parse(readFileSync(join(fixturesDirectory, name, "expected.json"), "utf8"));
}

function numbersFrom(first: number, last: number): readonly number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function sortedKinds(findings: readonly { readonly kind: FindingKind }[]): readonly FindingKind[] {
  return findings.map(({ kind }) => kind).toSorted();
}

function runCli({ directory, env }: Workspace, args: readonly string[] = []) {
  return spawnSync(process.execPath, [cliPath, ...args], { cwd: directory, env, encoding: "utf8" });
}
