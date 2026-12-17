import type { ChangedTestFiles } from "../git/index.js";
import type { DescribeBlock, Expect, TestCase, TestFile } from "../parse/index.js";
import type { RepoPath } from "../shared/types.js";

export type FilePair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly headPath: RepoPath }
  | { readonly state: "compared"; readonly basePath: RepoPath; readonly headPath: RepoPath };

/** The same pairs after parsing. A deleted file has no tree. */
export type ParsedPair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly head: TestFile }
  | { readonly state: "compared"; readonly base: TestFile; readonly head: TestFile };

export type MatchedFile =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | {
      readonly state: "added";
      readonly headPath: RepoPath;
      readonly tests: readonly AddedItem<TestCase>[];
      readonly describes: readonly AddedItem<DescribeBlock>[];
    }
  | {
      readonly state: "compared";
      readonly basePath: RepoPath;
      readonly headPath: RepoPath;
      readonly tests: readonly TestMatch[];
      readonly describes: readonly DescribeMatch[];
    };

/** A test or describe together with its enclosing describes, outermost first. */
export type Located<T> = { readonly node: T; readonly ancestors: readonly DescribeBlock[] };

export type AddedItem<T> = { readonly state: "added"; readonly head: Located<T> };

export type TestMatch =
  | AddedItem<TestCase>
  | { readonly state: "removed"; readonly base: Located<TestCase> }
  | {
      readonly state: "paired";
      readonly base: Located<TestCase>;
      readonly head: Located<TestCase>;
      readonly expectPairs: readonly ExpectPair[];
    };

export type DescribeMatch =
  | AddedItem<DescribeBlock>
  | {
      readonly state: "paired";
      readonly base: Located<DescribeBlock>;
      readonly head: Located<DescribeBlock>;
    };

export type ExpectPair = { readonly base: Expect; readonly head: Expect };

export function pairFiles(changes: ChangedTestFiles): readonly FilePair[] {
  return [
    ...changes.deleted.map((path): FilePair => ({ state: "deleted", basePath: path })),
    ...changes.added.map((path): FilePair => ({ state: "added", headPath: path })),
    ...changes.modified.map(
      (path): FilePair => ({ state: "compared", basePath: path, headPath: path }),
    ),
    ...changes.renamed.map(
      ({ from, to }): FilePair => ({ state: "compared", basePath: from, headPath: to }),
    ),
  ];
}

// Stub: reports no tests or describes until matching is implemented.
export function matchFile(pair: ParsedPair): MatchedFile {
  switch (pair.state) {
    case "deleted":
      return pair;
    case "added":
      return { state: "added", headPath: pair.head.path, tests: [], describes: [] };
    case "compared":
      return {
        state: "compared",
        basePath: pair.base.path,
        headPath: pair.head.path,
        tests: [],
        describes: [],
      };
  }
}
