import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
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

/** Builds the repo described by a fixture directory with `base/` and `head/`. */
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
  commitAll(workspace, "head");
  return workspace;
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

export function git({ directory, env }: Workspace, ...args: readonly string[]): void {
  execFileSync("git", args, { cwd: directory, env });
}

export function commitAll(workspace: Workspace, message: string): void {
  git(workspace, "add", "--all");
  git(workspace, "commit", "--quiet", "--message", message);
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
