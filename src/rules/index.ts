import type { DescribeBlock, Located, MatchedFile, TestCase } from "../match/index.js";

export type Finding =
  FileDeleted | TestDeleted | TestDisabled | OnlyAdded | ExpectCountDecreased | LiteralChanged;

export type FileDeleted = {
  readonly kind: "file-deleted";
  readonly path: string;
};

export type TestDeleted = {
  readonly kind: "test-deleted";
  readonly path: string;
  readonly testName: string;
  readonly basePath: string;
  readonly baseLine: number;
};

export type TestDisabled = {
  readonly kind: "test-disabled";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly modifier: "skip" | "todo";
  readonly appliedTo: "test" | "describe";
};

export type OnlyAdded = {
  readonly kind: "only-added";
  readonly path: string;
  readonly line: number;
  readonly target: { readonly type: "test" | "describe"; readonly name: string };
};

export type ExpectCountDecreased = {
  readonly kind: "expect-count-decreased";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly baseCount: number;
  readonly headCount: number;
};

export type LiteralChanged = {
  readonly kind: "literal-changed";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly matcher: string;
  readonly baseExpected: string;
  readonly headExpected: string;
};

export type FindingKind = Finding["kind"];
export type FindingOf<K extends FindingKind> = Extract<Finding, { readonly kind: K }>;

/** A finding kind without a rule, or a rule returning the wrong kind, fails to compile. */
export type Rules = {
  readonly [K in FindingKind]: (files: readonly MatchedFile[]) => readonly FindingOf<K>[];
};

// Stubs: the last four rules report nothing until they are implemented.
export const rules: Rules = {
  "file-deleted": findDeletedFiles,
  "test-deleted": findDeletedTests,
  "test-disabled": () => [],
  "only-added": () => [],
  "expect-count-decreased": () => [],
  "literal-changed": () => [],
};

function findDeletedFiles(files: readonly MatchedFile[]): readonly FileDeleted[] {
  return files
    .filter((file) => file.state === "deleted")
    .map((file) => ({ kind: "file-deleted", path: file.basePath }));
}

/**
 * The enclosing describe titles, outermost first, and the own title, joined with " > ".
 * A display name only: a title may itself contain " > ", so never compare tests by it.
 */
export function testNameOf(located: Located<TestCase | DescribeBlock>): string {
  return [...located.ancestors.map((ancestor) => ancestor.title), located.node.title].join(" > ");
}

// No exception for a test that was `skip` or `todo` at the base: INTENT lists none.
function findDeletedTests(files: readonly MatchedFile[]): readonly TestDeleted[] {
  return files.flatMap((file) =>
    file.state === "compared"
      ? file.tests.flatMap((match): readonly TestDeleted[] =>
          match.state === "removed"
            ? [
                {
                  kind: "test-deleted",
                  path: file.headPath,
                  testName: testNameOf(match.base),
                  basePath: file.basePath,
                  baseLine: match.base.node.line,
                },
              ]
            : [],
        )
      : [],
  );
}
