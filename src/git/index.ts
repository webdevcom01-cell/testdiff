import { spawnSync } from "node:child_process";
import type { CommitHash, RepoPath, Result } from "../shared/types.js";

export type NotAGitRepo = { readonly kind: "not-a-git-repo"; readonly directory: string };

export type BadRef = { readonly kind: "bad-ref"; readonly ref: string };

export type GitFailure = {
  readonly kind: "git-failure";
  readonly reason: "no-common-ancestor" | "no-commits" | "git-not-installed";
};

export type Comparison = {
  readonly baseRef: string;
  readonly mergeBase: CommitHash;
  readonly head: CommitHash;
  readonly changes: ChangedTestFiles;
};

/** Each path appears in exactly one list. Every path is a test file. */
export type ChangedTestFiles = {
  readonly added: readonly RepoPath[];
  readonly deleted: readonly RepoPath[];
  readonly modified: readonly RepoPath[];
  readonly renamed: readonly RenamePair[];
};

export type RenamePair = { readonly from: RepoPath; readonly to: RepoPath };

// Node's 1 MB default is too small for large diffs and generated test files.
const maxOutputBytes = 256 * 1024 * 1024;

/** SHA-1 or SHA-256. */
const fullHashPattern = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

/** `path` is relative to the repo root, with forward slashes. */
export function isTestFile(path: string): boolean {
  const directories = path.split("/");
  const fileName = directories.pop() ?? "";
  return (
    /\.(?:[cm]?[jt]s|[jt]sx)$/.test(fileName) &&
    (/\.(?:test|spec)\./.test(fileName) || directories.includes("__tests__"))
  );
}

export function compareRefs(
  directory: string,
  baseRef: string,
): Result<Comparison, NotAGitRepo | BadRef | GitFailure> {
  if (!isGitInstalled(directory)) {
    return { ok: false, error: { kind: "git-failure", reason: "git-not-installed" } };
  }
  if (runGit(directory, ["rev-parse", "--git-dir"]).exitCode !== 0) {
    return { ok: false, error: { kind: "not-a-git-repo", directory } };
  }
  const head = resolveCommit(directory, "HEAD");
  if (head === undefined) {
    return { ok: false, error: { kind: "git-failure", reason: "no-commits" } };
  }
  const base = resolveCommit(directory, baseRef);
  if (base === undefined) {
    return { ok: false, error: { kind: "bad-ref", ref: baseRef } };
  }
  const mergeBase = commitFrom(runGit(directory, ["merge-base", head, base]));
  if (mergeBase === undefined) {
    return { ok: false, error: { kind: "git-failure", reason: "no-common-ancestor" } };
  }
  const changes = listChangedTestFiles(directory, mergeBase, head);
  return { ok: true, value: { baseRef, mergeBase, head, changes } };
}

/** Throws when the path does not exist at the commit: callers pass only paths git has just listed. */
export function readFile(directory: string, commit: CommitHash, path: RepoPath): string {
  return runGitOrThrow(directory, ["cat-file", "blob", `${commit}:${path}`]);
}

/**
 * The content of the file at `path`, or `undefined` when the commit has no file there (nothing, or a
 * directory). `path` is a literal path from the repo root. Any other git failure throws.
 */
export function readOptionalFile(
  directory: string,
  commit: CommitHash,
  path: RepoPath,
): string | undefined {
  // Asking the tree first tells "not there" apart from a failed read; `cat-file` exits with the same
  // code for both.
  const listing = runGitOrThrow(directory, [
    "--literal-pathspecs",
    "ls-tree",
    "-z",
    "--full-tree",
    commit,
    "--",
    path,
  ]);
  for (const entry of listing.split("\0")) {
    // `mode type object TAB path`; only the path can contain a tab.
    const tab = entry.indexOf("\t");
    const [, type, object] = entry.slice(0, tab).split(" ");
    if (entry.slice(tab + 1) === path && type === "blob" && object !== undefined) {
      return runGitOrThrow(directory, ["cat-file", "blob", object]);
    }
  }
  return undefined;
}

type GitOutput = { readonly exitCode: number | null; readonly stdout: string };

function spawnGit(directory: string, args: readonly string[]) {
  return spawnSync("git", args, { cwd: directory, encoding: "utf8", maxBuffer: maxOutputBytes });
}

function isGitInstalled(directory: string): boolean {
  const { error } = spawnGit(directory, ["--version"]);
  return !(error !== undefined && "code" in error && error.code === "ENOENT");
}

function runGit(directory: string, args: readonly string[]): GitOutput {
  const { error, status, stdout } = spawnGit(directory, args);
  if (error !== undefined) {
    throw error;
  }
  return { exitCode: status, stdout };
}

function runGitOrThrow(directory: string, args: readonly string[]): string {
  const { exitCode, stdout } = runGit(directory, args);
  if (exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} exited with code ${exitCode}`);
  }
  return stdout;
}

function resolveCommit(directory: string, ref: string): CommitHash | undefined {
  return commitFrom(
    runGit(directory, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]),
  );
}

function commitFrom({ exitCode, stdout }: GitOutput): CommitHash | undefined {
  const hash = stdout.trimEnd();
  // The exit code is not enough: rev-parse accepts `^main` and prints `^<hash>`.
  return exitCode === 0 && fullHashPattern.test(hash) ? toCommitHash(hash) : undefined;
}

function listChangedTestFiles(
  directory: string,
  mergeBase: CommitHash,
  head: CommitHash,
): ChangedTestFiles {
  const output = runGitOrThrow(directory, [
    "diff",
    "-z",
    "--name-status",
    "--find-renames=50%",
    "-l0",
    "--no-ext-diff",
    "--no-color",
    // `diff.relative` would hide files outside the current directory and shorten the other paths.
    "--no-relative",
    mergeBase,
    head,
  ]);
  return classifyChanges(output);
}

/** Expects `status NUL path NUL`, with a second path after a rename status such as `R087`. */
function classifyChanges(output: string): ChangedTestFiles {
  const added: RepoPath[] = [];
  const deleted: RepoPath[] = [];
  const modified: RepoPath[] = [];
  const renamed: RenamePair[] = [];
  const listByStatus = new Map([
    ["A", added],
    ["D", deleted],
    ["M", modified],
    ["T", modified],
  ]);

  const fields = output.split("\0");
  // The output ends with NUL, so the last field is always empty.
  fields.pop();
  const remaining = fields.values();
  for (const status of remaining) {
    const path = nextPath(remaining);
    if (status.startsWith("R")) {
      const to = nextPath(remaining);
      if (isTestFile(path) && isTestFile(to)) {
        renamed.push({ from: path, to });
      } else if (isTestFile(path)) {
        deleted.push(path);
      } else if (isTestFile(to)) {
        added.push(to);
      }
      continue;
    }
    const list = listByStatus.get(status);
    if (list === undefined) {
      throw new Error(`unexpected git diff status ${status} for ${path}`);
    }
    if (isTestFile(path)) {
      list.push(path);
    }
  }
  return { added, deleted, modified, renamed };
}

function nextPath(fields: Iterator<string, undefined>): RepoPath {
  const { value } = fields.next();
  if (value === undefined) {
    throw new Error("git diff output ended before a path");
  }
  return toRepoPath(value);
}

function toRepoPath(path: string): RepoPath {
  return path as RepoPath;
}

function toCommitHash(hash: string): CommitHash {
  return hash as CommitHash;
}
