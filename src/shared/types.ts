export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export type NonEmpty<T> = readonly [T, ...T[]];

/** Path relative to the repo root, with forward slashes. */
export type RepoPath = string & { readonly __brand: "RepoPath" };

/** Full hash of a commit that git has confirmed exists. */
export type CommitHash = string & { readonly __brand: "CommitHash" };
