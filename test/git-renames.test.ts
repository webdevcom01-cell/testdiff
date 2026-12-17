import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { compareRefs } from "../src/git/index.js";
import { commitAll, createWorkspace, git, initRepo, type Workspace } from "./support/git-repo.js";

const noChanges = { added: [], deleted: [], modified: [], renamed: [] };

test("a test file renamed to a non-test file is deleted", () => {
  const { directory } = buildRenameRepo("sum.test.ts", "sum.ts");

  expect(compareRefs(directory, "main")).toMatchObject({
    ok: true,
    value: { changes: { ...noChanges, deleted: ["sum.test.ts"] } },
  });
});

test("a non-test file renamed to a test file is added", () => {
  const { directory } = buildRenameRepo("sum.ts", "sum.test.ts");

  expect(compareRefs(directory, "main")).toMatchObject({
    ok: true,
    value: { changes: { ...noChanges, added: ["sum.test.ts"] } },
  });
});

test("a test file renamed to another test file is renamed", () => {
  const { directory } = buildRenameRepo("sum.test.ts", "add.test.ts");

  expect(compareRefs(directory, "main")).toMatchObject({
    ok: true,
    value: { changes: { ...noChanges, renamed: [{ from: "sum.test.ts", to: "add.test.ts" }] } },
  });
});

test("paths are relative to the repo root even with diff.relative set", () => {
  const workspace = buildRenameRepo("sum.test.ts", "add.test.ts");
  git(workspace, "config", "diff.relative", "true");
  const subdirectory = join(workspace.directory, "src");
  mkdirSync(subdirectory);

  expect(compareRefs(subdirectory, "main")).toMatchObject({
    ok: true,
    value: { changes: { ...noChanges, renamed: [{ from: "sum.test.ts", to: "add.test.ts" }] } },
  });
});

/** The content stays the same, so git detects the rename. */
function buildRenameRepo(from: string, to: string): Workspace {
  const workspace = createWorkspace();
  useEnv(workspace.env);
  initRepo(workspace);
  writeFileSync(join(workspace.directory, from), "export const total = 1 + 2;\n");
  commitAll(workspace, "base");
  git(workspace, "switch", "--quiet", "--create", "change");
  git(workspace, "mv", from, to);
  commitAll(workspace, "head");
  return workspace;
}

/** compareRefs runs in this process, so git reads its configuration from `process.env`. */
function useEnv(env: NodeJS.ProcessEnv): void {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
}
