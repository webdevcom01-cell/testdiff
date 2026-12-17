import type { NonEmpty, RepoPath, Result } from "../shared/types.js";

export type ParseFailure = {
  readonly kind: "parse-failure";
  readonly path: RepoPath;
  readonly side: "base" | "head";
  readonly line: number;
  readonly message: string;
};

export type TestFile = { readonly path: RepoPath; readonly nodes: readonly TestNode[] };

export type TestNode = DescribeBlock | TestCase;

export type DescribeBlock = {
  readonly type: "describe";
  readonly title: string;
  readonly line: number;
  readonly modifiers: readonly Modifier[];
  readonly children: readonly TestNode[];
};

export type TestCase = {
  readonly type: "test";
  readonly title: string;
  readonly line: number;
  readonly modifiers: readonly Modifier[];
  readonly body: TestBody;
};

/** Aliases and options are already resolved: `xit` and `{ skip: true }` are `skip`, `fit` is `only`. */
export type Modifier = { readonly name: "skip" | "only" | "todo"; readonly line: number };

/** A test without a callback, such as `it.todo("...")`, cannot hold expects. */
export type TestBody =
  | { readonly type: "absent" }
  | {
      readonly type: "present";
      /** Body text without whitespace and comments, used to detect renamed tests. */
      readonly fingerprint: string;
      readonly expects: readonly Expect[];
    };

export type Expect = {
  /** Text inside `expect(...)`, without whitespace and comments. */
  readonly argument: string;
  readonly line: number;
  readonly matcher: Matcher;
};

export type Matcher =
  | { readonly type: "absent" }
  | { readonly type: "snapshot"; readonly chain: NonEmpty<string> }
  | {
      readonly type: "value";
      /** For example `["not", "toBe"]`. */
      readonly chain: NonEmpty<string>;
      readonly expected: readonly ExpectedArgument[];
    };

export type ExpectedArgument =
  | {
      readonly type: "literal";
      /** Equal for equal values: `'a'` and `"a"` have the same canonical form. */
      readonly canonical: string;
      readonly source: string;
    }
  | { readonly type: "expression"; readonly source: string };

// Stub until the parser is added in Step 2.
export function parseTestFile(
  path: RepoPath,
  _side: "base" | "head",
  _source: string,
): Result<TestFile, ParseFailure> {
  return { ok: true, value: { path, nodes: [] } };
}
