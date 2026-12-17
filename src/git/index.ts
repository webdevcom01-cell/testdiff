import type { CommitHash, RepoPath } from "../shared/types.js";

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
