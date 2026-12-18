import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { onTestFinished } from "vitest";

export type Setup = {
  /** Copy `base/` without creating a git repo. */
  readonly noRepo?: boolean;
  /** Commit `head/` on a branch with its own root commit. */
  readonly orphanHead?: boolean;
  /** Create the git repo and copy `base/` into it without committing. */
  readonly noCommits?: boolean;
  /** Run the CLI with an empty `PATH`. */
  readonly noGit?: boolean;
};

export type Workspace = { readonly directory: string; readonly env: NodeJS.ProcessEnv };

/** An empty temp directory, removed when the current test ends. */
export function createWorkspace(): Workspace {
  // Resolved because the temp directory is a symlink on macOS.
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "testdiff-")));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  return { directory, env: isolatedEnv(directory) };
}

export function initRepo(workspace: Workspace): void {
  git(workspace, "init", "--quiet", "--initial-branch=main");
}

/**
 * Builds the repo described by a fixture directory with `base/` and `head/`, plus the optional
 * `main-later/` and `uncommitted/`. The repo is left on the branch.
 */
export function buildWorkspace(fixtureDirectory: string, setup: Setup = {}): Workspace {
  const workspace = createWorkspace();
  const base = join(fixtureDirectory, "base");

  if (setup.noRepo) {
    copyTree(base, workspace.directory);
    return workspace;
  }
  initRepo(workspace);
  copyTree(base, workspace.directory);
  if (setup.noCommits) {
    return workspace;
  }
  commitAll(workspace, "base");
  if (setup.orphanHead) {
    // Also removes the tracked files.
    git(workspace, "switch", "--quiet", "--orphan", "change");
  } else {
    git(workspace, "switch", "--quiet", "--create", "change");
    git(workspace, "rm", "-r", "--quiet", ".");
  }
  copyTree(join(fixtureDirectory, "head"), workspace.directory);
  // A head tree equal to the base tree still needs its own commit on the branch.
  commitAll(workspace, "head", "--allow-empty");
  const mainLater = join(fixtureDirectory, "main-later");
  if (existsSync(mainLater)) {
    commitOnMain(workspace, mainLater);
  }
  const uncommitted = join(fixtureDirectory, "uncommitted");
  if (existsSync(uncommitted)) {
    // Neither staged nor committed.
    copyTree(uncommitted, workspace.directory);
  }
  return workspace;
}

/** Moves `main` on after the branch was created, then returns to the branch. */
function commitOnMain(workspace: Workspace, tree: string): void {
  git(workspace, "switch", "--quiet", "main");
  git(workspace, "rm", "-r", "--quiet", ".");
  copyTree(tree, workspace.directory);
  commitAll(workspace, "main-later");
  git(workspace, "switch", "--quiet", "change");
}

/** Built from scratch, so that variables such as `GIT_DIR` from a git hook cannot leak in. */
function isolatedEnv(directory: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: dirname(directory),
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
    GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
  };
}

/** Returns git's stdout. */
export function git({ directory, env }: Workspace, ...args: readonly string[]): string {
  return execFileSync("git", args, { cwd: directory, env, encoding: "utf8" });
}

export function commitAll(
  workspace: Workspace,
  message: string,
  ...options: readonly string[]
): void {
  git(workspace, "add", "--all");
  git(workspace, "commit", "--quiet", ...options, "--message", message);
}

/** Fixture sources end in `.txt`, so that neither Vitest nor testdiff treats them as tests. */
function copyTree(source: string, target: string): void {
  for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const directory = join(target, relative(source, entry.parentPath));
      mkdirSync(directory, { recursive: true });
      copyFileSync(
        join(entry.parentPath, entry.name),
        join(directory, entry.name.replace(/\.txt$/, "")),
      );
    }
  }
}
