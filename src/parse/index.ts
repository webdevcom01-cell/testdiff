import { type ParserOptions, type ParserPlugin, parse } from "@babel/parser";
import type { NonEmpty, RepoPath, Result } from "../shared/types.js";
import { buildTestTree } from "./test-tree.js";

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

export function parseTestFile(
  path: RepoPath,
  side: "base" | "head",
  source: string,
): Result<TestFile, ParseFailure> {
  try {
    const file = parse(source, parserOptions(path));
    return { ok: true, value: { path, nodes: buildTestTree(source, file) } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: { kind: "parse-failure", path, side, line: errorLine(error), message },
    };
  }
}

function parserOptions(path: RepoPath): ParserOptions {
  const extension = path.slice(path.lastIndexOf(".") + 1);
  return {
    errorRecovery: false,
    tokens: true,
    plugins: pluginsFor(extension),
    sourceType: sourceTypeFor(extension),
  };
}

function pluginsFor(extension: string): ParserPlugin[] {
  switch (extension) {
    case "ts":
    case "mts":
    case "cts":
      // Without "jsx": it would reject type assertions such as `<User>value`.
      return ["typescript"];
    case "tsx":
      return ["typescript", "jsx"];
    default:
      return ["jsx"];
  }
}

function sourceTypeFor(extension: string): "module" | "commonjs" | "unambiguous" {
  switch (extension) {
    case "mjs":
    case "mts":
      return "module";
    case "cjs":
      // Not for "cts": TypeScript allows `import` there, and Babel rejects it in "commonjs".
      return "commonjs";
    default:
      return "unambiguous";
  }
}

function errorLine(error: unknown): number {
  if (error instanceof Error && "loc" in error) {
    const { loc } = error;
    if (typeof loc === "object" && loc !== null && "line" in loc && typeof loc.line === "number") {
      return loc.line;
    }
  }
  return 1;
}
