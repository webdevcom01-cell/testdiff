import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { readOptionalFile } from "../src/git/index.js";
import type { CommitHash, RepoPath } from "../src/shared/types.js";
import { commitAll, createWorkspace, git, initRepo, type Workspace } from "./support/git-repo.js";

test("returns the content of a file that exists at the commit", () => {
  const { workspace, base } = buildRepo();

  expect(readOptionalFile(workspace.directory, base, path(".testdiff-allow"))).toBe(
    "a.test.ts Old reason\n",
  );
});

test("returns undefined for a file that does not exist at the commit", () => {
  const { workspace, base, head } = buildRepo();

  expect(readOptionalFile(workspace.directory, base, path("new.txt"))).toBeUndefined();
  expect(readOptionalFile(workspace.directory, head, path("new.txt"))).toBe(
    "added on the branch\n",
  );
});

test("returns undefined at a commit where the file was deleted", () => {
  const { workspace, head } = buildRepo();

  expect(readOptionalFile(workspace.directory, head, path("gone.txt"))).toBeUndefined();
});

test("returns an empty string for an empty file", () => {
  const { workspace, base } = buildRepo();

  expect(readOptionalFile(workspace.directory, base, path("empty.txt"))).toBe("");
});

test("reads paths from the repo root when run in a subdirectory", () => {
  const { workspace, base } = buildRepo();
  const subdirectory = join(workspace.directory, "src");

  expect(readOptionalFile(subdirectory, base, path(".testdiff-allow"))).toBe(
    "a.test.ts Old reason\n",
  );
  expect(readOptionalFile(subdirectory, base, path("src/nested.txt"))).toBe("nested\n");
});

test("a path is not a pattern", () => {
  const { workspace, base } = buildRepo();

  expect(readOptionalFile(workspace.directory, base, path("empty*"))).toBeUndefined();
});

test("returns undefined for a directory", () => {
  const { workspace, base } = buildRepo();

  expect(readOptionalFile(workspace.directory, base, path("src"))).toBeUndefined();
});

test("throws when git cannot read a file that exists", () => {
  const { workspace, base } = buildRepo();
  const blob = git(workspace, "rev-parse", `${base}:.testdiff-allow`).trimEnd();
  rmSync(join(workspace.directory, ".git", "objects", blob.slice(0, 2), blob.slice(2)));

  // The message of a failing git command, not a TypeError from a missing function.
  expect(() => readOptionalFile(workspace.directory, base, path(".testdiff-allow"))).toThrow(
    /exited with code/,
  );
});

const path = (value: string): RepoPath => value as RepoPath;

type Repo = { readonly workspace: Workspace; readonly base: CommitHash; readonly head: CommitHash };

/** `base` on main and `head` on a branch, with files that exist at only one of them. */
function buildRepo(): Repo {
  const workspace = createWorkspace();
  useEnv(workspace.env);
  initRepo(workspace);
  const { directory } = workspace;
  writeFileSync(join(directory, ".testdiff-allow"), "a.test.ts Old reason\n");
  writeFileSync(join(directory, "empty.txt"), "");
  writeFileSync(join(directory, "gone.txt"), "deleted on the branch\n");
  mkdirSync(join(directory, "src"));
  writeFileSync(join(directory, "src", "nested.txt"), "nested\n");
  commitAll(workspace, "base");
  const base = commitOf(workspace);
  git(workspace, "switch", "--quiet", "--create", "change");
  git(workspace, "rm", "--quiet", "gone.txt");
  writeFileSync(join(directory, "new.txt"), "added on the branch\n");
  commitAll(workspace, "head");
  return { workspace, base, head: commitOf(workspace) };
}

function commitOf(workspace: Workspace): CommitHash {
  return git(workspace, "rev-parse", "HEAD").trimEnd() as CommitHash;
}

/** readOptionalFile runs in this process, so git reads its configuration from `process.env`. */
function useEnv(env: NodeJS.ProcessEnv): void {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
}
