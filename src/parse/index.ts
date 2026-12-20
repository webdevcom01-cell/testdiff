import { type ParserPlugin, parse } from "@babel/parser";
import type { NonEmpty, RepoPath, Result } from "../shared/types.js";
import { readMarkers } from "./markers.js";
import { buildTestTree } from "./test-tree.js";

export type ParseFailure = {
  readonly kind: "parse-failure";
  readonly path: RepoPath;
  readonly side: "base" | "head";
  readonly line: number;
  readonly message: string;
};

export type TestFile = {
  readonly path: RepoPath;
  readonly nodes: readonly TestNode[];
  readonly markers: readonly Marker[];
};

export type Marker = {
  readonly line: number;
  /** The whole comment, trimmed. */
  readonly text: string;
  readonly reason: string | undefined;
  readonly ownLine: boolean;
};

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
  /** The last line of its call. */
  readonly endLine: number;
  readonly modifiers: readonly Modifier[];
  readonly body: TestBody;
};

/** Aliases and options are already resolved: `xit` and `{ skip: true }` are `skip`, `fit` and `{ only: true }` are `only`, `{ todo: true }` is `todo`. */
export type Modifier = { readonly name: "skip" | "only" | "todo"; readonly line: number };

/**
 * A test without a callback, such as `it.todo("...")`, cannot hold expects. A test with an options
 * object and a callback, such as `it("a", { todo: true }, fn)`, has a present body: it is disabled
 * through its `todo` modifier, not through its body.
 */
export type TestBody =
  | { readonly type: "absent" }
  | {
      readonly type: "present";
      /** Body text without whitespace and comments, used to detect renamed tests. */
      readonly fingerprint: string;
      readonly expects: readonly Expect[];
    };

export type Expect = {
  /**
   * Token text strictly between the call's own parentheses (after any type arguments),
   * without whitespace and comments, with one trailing comma dropped.
   */
  readonly argument: string;
  /** The line where the expect call starts. */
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

/** `source` is the raw source text. It may span several lines, which JSON escapes. */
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
  const extension = path.slice(path.lastIndexOf(".") + 1);
  const [firstPlugins, ...otherPlugins] = pluginSetsFor(extension);
  const first = parseWith(firstPlugins, extension, path, side, source);
  if (first.ok) {
    return first;
  }
  let furthest = first.error;
  for (const plugins of otherPlugins) {
    const next = parseWith(plugins, extension, path, side, source);
    if (next.ok) {
      return next;
    }
    if (isFurther(next.error, furthest)) {
      furthest = next.error;
    }
  }
  return { ok: false, error: furthest.failure };
}

/** The column decides between two failures on the same line. */
type LocatedFailure = { readonly failure: ParseFailure; readonly column: number };

function parseWith(
  plugins: readonly ParserPlugin[],
  extension: string,
  path: RepoPath,
  side: "base" | "head",
  source: string,
): Result<TestFile, LocatedFailure> {
  try {
    const file = parse(source, {
      errorRecovery: false,
      tokens: true,
      plugins: [...plugins],
      sourceType: sourceTypeFor(extension),
    });
    return {
      ok: true,
      value: { path, nodes: buildTestTree(source, file), markers: readMarkers(source, file) },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const { line, column } = errorPosition(error);
    return {
      ok: false,
      error: { failure: { kind: "parse-failure", path, side, line, message }, column },
    };
  }
}

function isFurther(a: LocatedFailure, b: LocatedFailure): boolean {
  return (
    a.failure.line > b.failure.line || (a.failure.line === b.failure.line && a.column > b.column)
  );
}

/** The plugin sets to try in order: the first one that parses the file wins. */
function pluginSetsFor(extension: string): NonEmpty<readonly ParserPlugin[]> {
  switch (extension) {
    case "ts":
    case "mts":
    case "cts":
      // Without "jsx": it would reject type assertions such as `<User>value`.
      return decoratorSets(["typescript"]);
    case "tsx":
      return decoratorSets(["typescript", "jsx"]);
    default:
      return [["jsx"]];
  }
}

// Babel rejects the two decorator plugins together, and each accepts syntax the other does not:
// only the legacy one allows parameter decorators, only the standard one `export @dec class`.
function decoratorSets(plugins: readonly ParserPlugin[]): NonEmpty<readonly ParserPlugin[]> {
  return [
    [...plugins, "decorators-legacy", "decoratorAutoAccessors"],
    [...plugins, "decorators", "decoratorAutoAccessors"],
  ];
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

function errorPosition(error: unknown): { readonly line: number; readonly column: number } {
  if (error instanceof Error && "loc" in error) {
    const { loc } = error;
    if (typeof loc === "object" && loc !== null && "line" in loc && "column" in loc) {
      const { line, column } = loc;
      if (typeof line === "number" && typeof column === "number") {
        return { line, column };
      }
    }
  }
  return { line: 1, column: 0 };
}
