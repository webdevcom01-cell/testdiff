import type {
  DescribeBlock,
  DescribeMatch,
  ExpectPair,
  Located,
  MatchedFile,
  TestCase,
  TestMatch,
} from "../match/index.js";

export type RuleFinding =
  FileDeleted | TestDeleted | TestDisabled | OnlyAdded | ExpectCountDecreased | LiteralChanged;

export type Finding = RuleFinding | AllowMissingReason;

export type AllowMissingReason = {
  readonly kind: "allow-missing-reason";
  /** The test file, or `.testdiff-allow`. */
  readonly path: string;
  readonly line: number;
  readonly source: "marker" | "allow-file";
};

export type AllowSource =
  | { readonly type: "marker"; readonly path: string; readonly line: number }
  | { readonly type: "allow-file"; readonly line: number };

export type AllowedFinding = {
  /** `allow-missing-reason` can never be allowed. */
  readonly finding: RuleFinding;
  /** Never empty. */
  readonly reason: string;
  readonly source: AllowSource;
};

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

/**
 * A rule finding kind without a rule, or a rule returning the wrong kind, fails to compile.
 * `allow-missing-reason` has no rule: it comes from allow, not from a rule.
 */
export type Rules = {
  readonly [K in RuleFinding["kind"]]: (files: readonly MatchedFile[]) => readonly FindingOf<K>[];
};

export const rules: Rules = {
  "file-deleted": findDeletedFiles,
  "test-deleted": findDeletedTests,
  "test-disabled": findDisabledTests,
  "only-added": findAddedOnly,
  "expect-count-decreased": findDecreasedExpectCounts,
  "literal-changed": findChangedLiterals,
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

/** What disables a test: the modifier, its line, and whether it sits on the test or a describe. */
export type DisabledBy = Pick<TestDisabled, "modifier" | "line" | "appliedTo">;

type Modifiers = TestCase["modifiers"];

/**
 * The only place that decides "disabled". Of several sources the closest wins: the test's own
 * modifier, then the innermost disabled enclosing describe.
 */
export function disabledBy(located: Located<TestCase>): DisabledBy | undefined {
  const own = disablingModifier(located.node.modifiers);
  if (own) {
    return { ...own, appliedTo: "test" };
  }
  for (const ancestor of located.ancestors.toReversed()) {
    const inherited = disablingModifier(ancestor.modifiers);
    if (inherited) {
      return { ...inherited, appliedTo: "describe" };
    }
  }
  return undefined;
}

function disablingModifier(
  modifiers: Modifiers,
): Pick<DisabledBy, "modifier" | "line"> | undefined {
  for (const { name, line } of modifiers) {
    if (name === "skip" || name === "todo") {
      return { modifier: name, line };
    }
  }
  return undefined;
}

function findDisabledTests(files: readonly MatchedFile[]): readonly TestDisabled[] {
  return files.flatMap((file) =>
    file.state === "compared"
      ? file.tests.flatMap((match) => disabledSinceBase(file.headPath, match))
      : [],
  );
}

function disabledSinceBase(path: string, match: TestMatch): readonly TestDisabled[] {
  // A test already disabled at the base never triggers the finding, whatever changes.
  if (match.state !== "paired" || disabledBy(match.base)) {
    return [];
  }
  const disabled = disabledBy(match.head);
  return disabled
    ? [
        {
          kind: "test-disabled",
          path,
          line: disabled.line,
          testName: testNameOf(match.head),
          modifier: disabled.modifier,
          appliedTo: disabled.appliedTo,
        },
      ]
    : [];
}

function findAddedOnly(files: readonly MatchedFile[]): readonly OnlyAdded[] {
  return files.flatMap((file) =>
    file.state === "deleted"
      ? []
      : [...file.tests, ...file.describes].flatMap((match) => onlySinceBase(file.headPath, match)),
  );
}

// Only the node's own modifiers count: a test inside a `describe.only` is not reported, the
// describe is. A renamed describe is unpaired (A5), so it and the describes inside it are new.
function onlySinceBase(path: string, match: TestMatch | DescribeMatch): readonly OnlyAdded[] {
  if (match.state === "removed") {
    return [];
  }
  if (match.state === "paired" && onlyModifier(match.base.node.modifiers)) {
    return [];
  }
  const only = onlyModifier(match.head.node.modifiers);
  return only
    ? [
        {
          kind: "only-added",
          path,
          line: only.line,
          target: { type: match.head.node.type, name: testNameOf(match.head) },
        },
      ]
    : [];
}

function onlyModifier(modifiers: Modifiers): Modifiers[number] | undefined {
  return modifiers.find(({ name }) => name === "only");
}

function findDecreasedExpectCounts(files: readonly MatchedFile[]): readonly ExpectCountDecreased[] {
  return files.flatMap((file) =>
    file.state === "compared"
      ? file.tests.flatMap((match) => expectCountDecrease(file.headPath, match))
      : [],
  );
}

function expectCountDecrease(path: string, match: TestMatch): readonly ExpectCountDecreased[] {
  // A1: a test disabled at HEAD is skipped, whether or not it was disabled at the base.
  if (match.state !== "paired" || disabledBy(match.head)) {
    return [];
  }
  const baseCount = expectCountOf(match.base.node.body);
  const headCount = expectCountOf(match.head.node.body);
  return headCount < baseCount
    ? [
        {
          kind: "expect-count-decreased",
          path,
          line: match.head.node.line,
          testName: testNameOf(match.head),
          baseCount,
          headCount,
        },
      ]
    : [];
}

// A test without a callback holds no expects, so losing the callback loses every expect.
function expectCountOf(body: TestCase["body"]): number {
  return body.type === "present" ? body.expects.length : 0;
}

function findChangedLiterals(files: readonly MatchedFile[]): readonly LiteralChanged[] {
  return files.flatMap((file) =>
    file.state === "compared"
      ? file.tests.flatMap((match) => literalChanges(file.headPath, match))
      : [],
  );
}

function literalChanges(path: string, match: TestMatch): readonly LiteralChanged[] {
  // A1: a test disabled at HEAD is skipped, whether or not it was disabled at the base.
  if (match.state !== "paired" || disabledBy(match.head)) {
    return [];
  }
  const testName = testNameOf(match.head);
  return match.expectPairs.flatMap(({ base, head }): readonly LiteralChanged[] =>
    base.matcher.type === "value" &&
    head.matcher.type === "value" &&
    hasChangedLiteral(base.matcher.expected, head.matcher.expected)
      ? [
          {
            kind: "literal-changed",
            path,
            line: head.line,
            testName,
            matcher: head.matcher.chain.join("."),
            baseExpected: sourcesOf(base.matcher.expected),
            headExpected: sourcesOf(head.matcher.expected),
          },
        ]
      : [],
  );
}

// rules may not import from parse, so the argument type is taken from the pair that match exports.
type ExpectedArguments = Extract<
  ExpectPair["head"]["matcher"],
  { readonly type: "value" }
>["expected"];

/**
 * A3: one position with a different literal on both sides is enough. A position that exists on
 * one side only, or holds an expression on either side, is not compared (INTENT known gap).
 */
function hasChangedLiteral(base: ExpectedArguments, head: ExpectedArguments): boolean {
  return base.some((baseArgument, position) => {
    const headArgument = head[position];
    return (
      baseArgument.type === "literal" &&
      headArgument?.type === "literal" &&
      baseArgument.canonical !== headArgument.canonical
    );
  });
}

const sourcesOf = (expected: ExpectedArguments): string =>
  expected.map((argument) => argument.source).join(", ");
