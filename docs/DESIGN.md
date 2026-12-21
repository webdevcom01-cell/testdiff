# testdiff: design

Implements [INTENT.md](INTENT.md). Sections 1-3 describe v0.1, section 4 records the tool decisions, section 5 records the resolved INTENT questions, section 6 records the known limitations, and section 7 describes the v0.2 allow mechanism and what it changes in sections 1 and 2.

## 1. Modules and boundaries

| Module | Responsibility | I/O |
|---|---|---|
| `git` | The only module that runs git: merge-base, changed test files, rename pairs, file content at a commit | Runs git |
| `parse` | Source text to test tree. A syntax error is returned as a value with the file path | None |
| `match` | Pairs files (using git's rename pairs), then tests, `describe` blocks and expects | None |
| `rules` | One function per finding kind: matched files in, findings out | None |
| `report` | Findings to the JSON report | None |
| `cli` | Reads args, calls the other modules in order, writes stdout and stderr, sets the exit code | Process |
| `shared` | Types only: the Shared types in section 2. No runtime code, imports nothing | None |

### Data flow

```text
args -> cli
         |
         |  git.compareRefs        -> changed test files + rename pairs
         |  match.pairFiles        -> file pairs: deleted | added | compared
         |  git.readFile           -> source text (added and compared files only)
         |  parse.parseTestFile    -> test trees, or parse-failure
         |  match.matchFile        -> paired, removed and added tests
         |  rules                  -> findings
         |  report.buildReport     -> report
         v
stdout / stderr / exit code
```

`git.readFile` reads the base side of a compared file at `Comparison.mergeBase` and the head side at `Comparison.head`.

### Dependencies

```text
cli ---> git, parse, match, rules, report
report ---> rules (Finding type), git (Comparison type)
rules ----> match (matched types, including the parse types match re-exports)
match ----> parse (tree types), git (ChangedTestFiles type)
```

Every module may also import types from `shared`.

Only `cli` calls across modules. The other arrows are type-only imports, and none point back.

### Consequences

- A deleted file has no counterpart at HEAD, so it is not a "compared file": it is neither read nor parsed, and a syntax error in it cannot cause exit 2.
- A syntax error in the base version of a compared file does cause exit 2, even when HEAD fixes it. This follows from the INTENT rule "parse failure in any compared file".
- If a test file is renamed to a path that is not a test file, `git` returns it as deleted. The reverse is returned as added.
- Rename detection uses git's default 50% similarity, passed explicitly, with no limit on file count (`-l0`). Otherwise git skips the exhaustive search in very large diffs, and renamed files would be reported as deleted.
- One predicate in `rules` decides whether a test is disabled, directly or through an enclosing `describe`. `expect-count-decreased` and `literal-changed` skip any test that is disabled at HEAD. `test-disabled` reports a paired test, renamed ones included, that is disabled at HEAD but was not at the base. A test added on the branch is never reported.
- `git` checks in this order: git is installed, the directory is a repo, `HEAD` has a commit, the base ref exists, a common ancestor exists. A repo without commits is therefore `git-failure`, not `bad-ref`.
- Paths are always relative to the repo root, even when the CLI runs in a subdirectory or the user sets `diff.relative`. `git diff` therefore gets `--no-relative`.
- Node exits with code 1 on an uncaught exception, which here means "findings". `cli` therefore needs a last-resort handler that turns any crash into exit 2.

## 2. Types

### Shared

```ts
type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

type NonEmpty<T> = readonly [T, ...T[]];

/** Path relative to the repo root, with forward slashes. */
type RepoPath = string & { readonly __brand: "RepoPath" };

/** Full hash of a commit that git has confirmed exists. */
type CommitHash = string & { readonly __brand: "CommitHash" };
```

### Tool errors

```ts
type NotAGitRepo = { readonly kind: "not-a-git-repo"; readonly directory: string };
type BadRef = { readonly kind: "bad-ref"; readonly ref: string };
type ParseFailure = {
  readonly kind: "parse-failure";
  readonly path: RepoPath;
  readonly side: "base" | "head";
  readonly line: number;
  readonly message: string;
};

type UsageError = { readonly kind: "usage-error"; readonly argument: string };
type GitFailure = {
  readonly kind: "git-failure";
  readonly reason: "no-common-ancestor" | "no-commits" | "git-not-installed";
};

type ToolError = NotAGitRepo | BadRef | ParseFailure | UsageError | GitFailure;
```

Each function returns only the errors it can produce. No module throws across its boundary; a parser that throws is caught inside `parse`. This is the rule for expected errors. `compareRefs`, like `readFile`, throws only on unexpected git failures: a spawn error other than ENOENT, a failing `git diff`, or `git diff` output it cannot read (an unknown status, or output that ends before a path). These are bugs, handled by the last-resort handler in `cli` as exit 2.

### git

```ts
type Comparison = {
  readonly baseRef: string;
  readonly mergeBase: CommitHash;
  readonly head: CommitHash;
  readonly changes: ChangedTestFiles;
};

/** Each path appears in exactly one list. Every path is a test file. */
type ChangedTestFiles = {
  readonly added: readonly RepoPath[];
  readonly deleted: readonly RepoPath[];
  readonly modified: readonly RepoPath[];
  readonly renamed: readonly RenamePair[];
};

type RenamePair = { readonly from: RepoPath; readonly to: RepoPath };

declare function compareRefs(
  directory: string,
  baseRef: string,
): Result<Comparison, NotAGitRepo | BadRef | GitFailure>;

declare function readFile(directory: string, commit: CommitHash, path: RepoPath): string;
```

`readFile` has no error case because it is only called with paths git has just listed. A failure there is a bug, handled by the last-resort handler.

### parse

Recognised syntax:

- **Base names:** `it`, `test`, `describe`. Aliases: `xit`, `xtest` and `xdescribe` are `skip`; `fit` and `fdescribe` are `only`.
- **Chain properties:** `skip`, `only`, `todo`, `concurrent`, `sequential`, `fails`, `failing`, `shuffle`, in any order. Only `skip`, `only` and `todo` become modifiers.
- **Curried forms:** the chain may end in one of `each`, `for`, `skipIf` or `runIf`, as in `it.skip.each(table)(title, fn)`. `each` and `for` also accept a tagged template, and are one test case. `skipIf` and `runIf` add no modifier.
- **Anything else is not a test:** a call with any other property in its chain (`test.extend`, `test.beforeEach`), or with a curried property that is not last (`it.each.skip`), produces no node.
- **Options:** `{ skip: true }`, `{ only: true }` and `{ todo: true }` among the arguments are `skip`, `only` and `todo` modifiers. Any object literal among the arguments after the title counts, wherever it stands. A key counts when it is a non-computed identifier or string, and only the literal value `true` gives a modifier. Modifiers from the chain come first, then those from options, in source order.
- **Lines:** a test's or describe's `line` is the line where its call starts. An alias modifier has the line of the alias name (`xit`, `fit`, ...), a chain modifier the line of its property (`.skip`), an option modifier the line of its key.
- **Callback:** the first function argument after the title; if there is none, the first argument after the title that is neither an object literal nor a numeric literal; otherwise the body is absent.
- **Parser options per extension:**

| Extension | Plugins | `sourceType` |
|---|---|---|
| `ts` | `typescript` | `unambiguous` |
| `tsx` | `typescript`, `jsx` | `unambiguous` |
| `mts` | `typescript` | `module` |
| `cts` | `typescript` | `unambiguous` |
| `js`, `jsx` | `jsx` | `unambiguous` |
| `mjs` | `jsx` | `module` |
| `cjs` | `jsx` | `commonjs` |

A `ts`, `mts`, `cts` or `tsx` file is parsed up to twice, first with `decorators-legacy` and `decoratorAutoAccessors` added to its plugins and, if that fails, with `decorators` and `decoratorAutoAccessors`; if both fail, the `ParseFailure` is the error further into the file (later line, then later column).

Recognised expects:

- **Expect calls:** a call whose callee is the identifier `expect` or the non-computed member `expect.soft`. Nothing else counts: not `expect.assertions`, `expect.hasAssertions`, `expect.poll`, `expect.any` or `expect.objectContaining`.
- **Expect argument:** `Expect.argument` is the token text strictly between the call's own parentheses (after any type arguments, as in `expect<number>(x)`), without whitespace and comments, with one trailing comma dropped. `expect(x,)` and `expect(x)` have the same argument, and `expect((a), b)` gives `(a),b`.
- **Nested expects:** every expect call written lexically inside the test's callback function belongs to that test, at any depth: in nested callbacks, in helpers defined inside the callback, and inside the arguments of another expect or matcher call. `expect(() => { expect(a).toBe(1); }).not.toThrow()` has two expects. Expects are kept in source order, so an outer expect comes before the expects nested inside it. An expect outside any test callback (hooks, helpers defined outside, `describe` bodies) belongs to no test, and a test whose callback is not a function has no expects.
- **Matchers:** a chain of non-computed member accesses after the expect call that ends in a call is a `value` matcher, with the property names as its `chain`. Anything else (no member access, a chain that does not end in a call, a computed member) is `absent`.
- **Snapshot matchers:** a chain whose last name is `toMatchSnapshot`, `toMatchInlineSnapshot`, `toThrowErrorMatchingSnapshot`, `toThrowErrorMatchingInlineSnapshot` or `toMatchFileSnapshot` is a `snapshot` matcher.
- **Literals:** a string literal, a template literal without expressions, a numeric literal, a numeric literal with unary `-`, `true`, `false`, `null`, the identifier `undefined`, or an object or array made only of these. Object keys must be non-computed identifier, string or numeric keys, without spread, methods, shorthand or getters. Arrays must have no holes and no spread. Everything else is an `expression`, including `1n`, `NaN`, `Infinity`, regexes and `x as const`. An object with a non-computed `__proto__` key is an `expression` too, because that key sets the prototype instead of adding a property.
- **Canonical form:** equal exactly when the values are equal. Strings are compared by value, so `'a'`, `"a"` and `` `a` `` match. Numbers are compared by value, so `1.0`, `1e0` and `0x1` match, but `-0` stays distinct from `0`. Object keys are converted as JavaScript converts property keys (`1`, `"1"` and `0x1` are the same key) and sorted, and of duplicate keys the last wins. Strings, numbers, booleans, `null` and `undefined` never collide: `"1"` differs from `1`, and `"undefined"` from `undefined`.

```ts
type TestFile = { readonly path: RepoPath; readonly nodes: readonly TestNode[] };

type TestNode = DescribeBlock | TestCase;

type DescribeBlock = {
  readonly type: "describe";
  readonly title: string;
  readonly line: number;
  readonly modifiers: readonly Modifier[];
  readonly children: readonly TestNode[];
};

type TestCase = {
  readonly type: "test";
  readonly title: string;
  readonly line: number;
  readonly modifiers: readonly Modifier[];
  readonly body: TestBody;
};

/** Aliases and options are already resolved: `xit` and `{ skip: true }` are `skip`, `fit` and `{ only: true }` are `only`, `{ todo: true }` is `todo`. */
type Modifier = { readonly name: "skip" | "only" | "todo"; readonly line: number };

/**
 * A test without a callback, such as `it.todo("...")`, cannot hold expects. A test with an options
 * object and a callback, such as `it("a", { todo: true }, fn)`, has a present body: it is disabled
 * through its `todo` modifier, not through its body.
 */
type TestBody =
  | { readonly type: "absent" }
  | {
      readonly type: "present";
      /** Body text without whitespace and comments, used to detect renamed tests. */
      readonly fingerprint: string;
      readonly expects: readonly Expect[];
    };

type Expect = {
  /**
   * Token text strictly between the call's own parentheses (after any type arguments),
   * without whitespace and comments, with one trailing comma dropped.
   */
  readonly argument: string;
  /** The line where the expect call starts. */
  readonly line: number;
  readonly matcher: Matcher;
};

type Matcher =
  | { readonly type: "absent" }
  | { readonly type: "snapshot"; readonly chain: NonEmpty<string> }
  | {
      readonly type: "value";
      /** For example `["not", "toBe"]`. */
      readonly chain: NonEmpty<string>;
      readonly expected: readonly ExpectedArgument[];
    };

/** `source` is the raw source text. It may span several lines, which JSON escapes. */
type ExpectedArgument =
  | {
      readonly type: "literal";
      /** Equal for equal values: `'a'` and `"a"` have the same canonical form. */
      readonly canonical: string;
      readonly source: string;
    }
  | { readonly type: "expression"; readonly source: string };

declare function parseTestFile(
  path: RepoPath,
  side: "base" | "head",
  source: string,
): Result<TestFile, ParseFailure>;
```

### match

Matching details:

- **Keys:** a test or `describe` key is the list of the enclosing `describe` titles, outermost first, plus its own title. An expect group is the pair of `argument` and matcher chain; an `absent` matcher has no chain. Both are compared as lists or structures, element by element, never as one joined string: a `describe` titled `a > b` does not match `describe` `b` inside `describe` `a`.
- **Renamed tests:** looked for only among the tests the keys left unpaired. Each `removed` test, in base source order, takes the first still-unpaired `added` test in head source order whose body is `present` with the same `fingerprint`. An added test accounts for only one removed test, the `describe` chain does not need to match, and `absent` bodies never count as identical. A renamed pair is `paired`.
- **Ancestors:** a `paired` test or `describe` carries its base `Located` with the base ancestors and its head `Located` with the head ancestors.
- **Identical expects:** the same `argument`, the same matcher type and chain, and the same expected arguments, comparing `canonical` for literals and `source` for expressions. The line does not count. Within a group the identical expects pair first, then the rest in source order.
- **Output order:** `paired` and `removed` in base source order, then `added` in head source order.

```ts
type FilePair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly headPath: RepoPath }
  | { readonly state: "compared"; readonly basePath: RepoPath; readonly headPath: RepoPath };

/** The same pairs after parsing. A deleted file has no tree. */
type ParsedPair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly head: TestFile }
  | { readonly state: "compared"; readonly base: TestFile; readonly head: TestFile };

type MatchedFile =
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
type Located<T> = { readonly node: T; readonly ancestors: readonly DescribeBlock[] };

type AddedItem<T> = { readonly state: "added"; readonly head: Located<T> };

type TestMatch =
  | AddedItem<TestCase>
  | { readonly state: "removed"; readonly base: Located<TestCase> }
  | {
      readonly state: "paired";
      readonly base: Located<TestCase>;
      readonly head: Located<TestCase>;
      readonly expectPairs: readonly ExpectPair[];
    };

type DescribeMatch =
  | AddedItem<DescribeBlock>
  | {
      readonly state: "paired";
      readonly base: Located<DescribeBlock>;
      readonly head: Located<DescribeBlock>;
    };

type ExpectPair = { readonly base: Expect; readonly head: Expect };

declare function pairFiles(changes: ChangedTestFiles): readonly FilePair[];
declare function matchFile(pair: ParsedPair): MatchedFile;
```

### rules and Finding

`Finding` is both the output of `rules` and part of the public report.

Rule details:

- **`test-disabled`, one finding per test:** a test disabled by several sources at once is reported once.
- **`test-disabled`, closest source:** the reported `modifier`, `line` and `appliedTo` come from the closest source: the test's own modifier first, then the innermost disabled enclosing `describe`.
- **Several modifiers on one node:** when a node has several `skip`, `todo` or `only` modifiers, the first one in source order gives the reported modifier and line.
- **Names:** `testName` and `target.name` use the head names; only `test-deleted` uses the base name.
- **`describe.todo`:** disables the tests inside it like `describe.skip`. `describe(..., { todo: true }, ...)` does the same.
- **`only-added`, own modifier:** compares a node's own `only` modifier at head and base.
- **`only-added`, inside `describe.only`:** tests inside a `describe.only` are not reported separately.
- **`only-added`, renamed `describe`:** a renamed `describe` counts as new (A5), and so does every `describe` nested inside it, because their keys change too. A test keeps its pairing through the rename step, so an existing `it.only` inside a renamed `describe` is not reported.
- **`only-added`, new file:** a test or `describe` with `only` in a test file that is new on the branch is reported too.
- **`only-added` with `test-disabled`:** `it.only.skip` gives both `test-disabled` and `only-added`: two different weakenings, so two findings.
- **Moved and changed test:** a test that moves to another `describe` and also changes its body is reported as `test-deleted` plus, if it has `.only`, `only-added`, as a consequence of INTENT "Known risk".
- **`expect-count-decreased`, disabled tests:** a test disabled at HEAD is skipped through `disabledBy` (A1).
- **`expect-count-decreased`, `absent` body:** an `absent` body counts as 0 expects, so a test that loses its callback and is not disabled is reported.
- **`expect-count-decreased`, test without a body:** Vitest marks a test without a body as `todo`. testdiff does not: such a test is not disabled, so losing the callback is reported as `expect-count-decreased` with `headCount` 0.
- **`literal-changed`, disabled tests:** a test disabled at HEAD is skipped through `disabledBy` (A1).
- **`literal-changed`, argument positions:** `canonical` is compared at each argument position that exists on both sides, and one finding is reported per expect pair.
- **`literal-changed`, `matcher`:** the chain joined with `.`.
- **`literal-changed`, `baseExpected` and `headExpected`:** the argument sources joined with `, `.

```ts
type Finding =
  | FileDeleted
  | TestDeleted
  | TestDisabled
  | OnlyAdded
  | ExpectCountDecreased
  | LiteralChanged;

type FileDeleted = {
  readonly kind: "file-deleted";
  readonly path: string;
};

type TestDeleted = {
  readonly kind: "test-deleted";
  readonly path: string;
  readonly testName: string;
  readonly basePath: string;
  readonly baseLine: number;
};

type TestDisabled = {
  readonly kind: "test-disabled";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly modifier: "skip" | "todo";
  readonly appliedTo: "test" | "describe";
};

type OnlyAdded = {
  readonly kind: "only-added";
  readonly path: string;
  readonly line: number;
  readonly target: { readonly type: "test" | "describe"; readonly name: string };
};

type ExpectCountDecreased = {
  readonly kind: "expect-count-decreased";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly baseCount: number;
  readonly headCount: number;
};

type LiteralChanged = {
  readonly kind: "literal-changed";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly matcher: string;
  readonly baseExpected: string;
  readonly headExpected: string;
};

type FindingKind = Finding["kind"];
type FindingOf<K extends FindingKind> = Extract<Finding, { readonly kind: K }>;

/** A finding kind without a rule, or a rule returning the wrong kind, fails to compile. */
type Rules = {
  readonly [K in FindingKind]: (files: readonly MatchedFile[]) => readonly FindingOf<K>[];
};

declare const rules: Rules;
```

### JSON report (public contract)

```ts
type Report<F extends readonly Finding[] = readonly Finding[]> = {
  readonly schemaVersion: 1;
  readonly base: { readonly ref: string; readonly mergeBase: string };
  readonly head: { readonly commit: string };
  readonly findings: F;
};

type ReportOutcome =
  | { readonly type: "clean"; readonly report: Report<readonly []> }
  | { readonly type: "findings"; readonly report: Report<NonEmpty<Finding>> };

declare function buildReport(
  comparison: Comparison,
  findings: readonly Finding[],
): ReportOutcome;
```

| Field | Meaning |
|---|---|
| `schemaVersion` | Always `1`. Changes only when an existing field is removed or changes meaning |
| `base.ref` | The base ref as given, or `main` |
| `base.mergeBase` | Full hash of the merge-base commit that was compared |
| `head.commit` | Full hash of `HEAD` |
| `findings` | Sorted by `path`, then line, then `kind`. A finding without `line` sorts as line 0. Ties are broken by `baseLine` (a finding without it counts as 0), then by name: `testName`, or `target.name` for `only-added` (a finding with neither counts as `""`). Names are compared by code unit, not by locale. Empty when there are none |
| `kind` | The finding kind. Decides which other fields are present |
| `path` | Path at HEAD, relative to the repo root. For `file-deleted`, the path at the merge-base |
| `line` | 1-based line at HEAD: the modifier for `test-disabled` and `only-added`, the test for `expect-count-decreased`, the expect for `literal-changed` |
| `testName` | `describe` chain and title joined with ` > ` |
| `basePath`, `baseLine` | Where a deleted test was at the merge-base. `basePath` differs from `path` if the file was renamed |
| `modifier`, `appliedTo` | Which modifier disabled the test, and whether it is on the test itself or an enclosing `describe` |
| `target` | What carries the new `.only`, with its name in the same form as `testName` |
| `baseCount`, `headCount` | Number of `expect()` calls before and after |
| `matcher` | Matcher chain, for example `not.toBe` |
| `baseExpected`, `headExpected` | Source text of the matcher arguments before and after. Text is used because JSON cannot represent `undefined` |

Consumers must ignore fields and finding kinds they do not know. A non-empty `findings` array always means exit code 1.

### cli and exit codes

```ts
type Outcome = ReportOutcome | { readonly type: "tool-error"; readonly error: ToolError };

/** A new outcome type without an exit code fails to compile. */
type ExitCodes = {
  readonly [T in Outcome["type"]]: { clean: 0; findings: 1; "tool-error": 2 }[T];
};

/** A new tool error without a message fails to compile. */
type ErrorMessages = {
  readonly [K in ToolError["kind"]]: (error: Extract<ToolError, { readonly kind: K }>) => string;
};

declare const exitCodes: ExitCodes;
declare const errorMessages: ErrorMessages;

type Options = { readonly baseRef: string };

declare function parseArgs(args: readonly string[]): Result<Options, UsageError>;
declare function run(args: readonly string[], directory: string): Outcome;
```

The base ref is passed as `--base <ref>` only. Any other argument is `usage-error`.

| Outcome | stdout | stderr | Exit code |
|---|---|---|---|
| `clean` | Report | Empty | 0 |
| `findings` | Report | Empty | 1 |
| `tool-error` | Empty | Message | 2 |

The stderr format for tool errors is `testdiff: <kind>: <message>`.

An uncaught crash prints `testdiff: unexpected error: <message>` on stderr, with empty stdout and exit code 2.

### States the types rule out

- A clean outcome with findings, or a findings outcome without any
- A `todo` without a callback that has expects
- A removed test or file with data from HEAD
- A finding with fields from another kind
- A relative ref used where a resolved commit is required

Not expressible in types, so covered by tests: `headCount < baseCount`, and each path being in only one `ChangedTestFiles` list.

### How v0.2 fits into schemaVersion 1

v0.2 adds a top-level `allowed` array. Each entry holds a finding and its required, non-empty reason. `findings` keeps only what is not allowed, so "non-empty `findings` means exit code 1" stays true for tools written against v0.1. An optional `allowed` field on each finding would also be additive, but it would break that guarantee.

`allow-missing-reason` becomes a new kind in `findings`, which the "ignore unknown kinds" rule already permits.

## 3. Fixtures

Each fixture is a directory named after its INTENT number, for example `fixtures/03-expect-removed/`:

| Entry | Content | Required |
|---|---|---|
| `base/` | Complete file tree of the base commit on `main` | Yes |
| `head/` | Complete file tree of the head commit on the branch. A file missing here is deleted | Yes, unless the fixture has no commits or is not a git repo |
| `main-later/` | Complete file tree of a later commit on `main` (41) | No |
| `uncommitted/` | Files written after the head commit and left uncommitted (42) | No |
| `expected.json` | Expected exit code, expected findings, and optional CLI args (14, 45) | Yes |

Fields of `expected.json`:

| Field | Content | Required |
|---|---|---|
| `exitCode` | Expected exit code | Yes |
| `findings` | Expected findings in report order: `kind`, plus any other fields to check | Yes |
| `allowed` | Expected allowed findings in report order, compared exactly (v0.2) | No; when absent, `allowed` must be empty |
| `args` | CLI arguments | No |
| `errorKind` | Expected tool error kind on stderr | For exit 2 |
| `errorReason` | Expected `git-failure` reason on stderr | No |
| `setup` | Flags: `noRepo` (43), `orphanHead` (46), `noCommits` (47), `noGit` (48) | No |

- **Run:** a script creates a temporary repo, commits `base/`, creates a branch, commits `head/` with `--allow-empty`, and applies the optional steps: `main-later/` is committed on `main` after the head commit, and `uncommitted/` is written to the working tree without staging. The test then runs the built CLI as a separate process.
- **Branch:** the branch is called `change`.
- **Unchanged head:** `head/` may equal `base/`.
- **Uncommitted files:** `uncommitted/` overlays files on the working tree after the `main-later/` step; it cannot express a deleted file.
- **Fixture 42:** commits a harmless change to the same test file on the branch, so that the file is compared and read; only then does the uncommitted `.skip` prove that uncommitted changes are ignored.
- **Assertions:** exit code and the exact list of finding kinds, so an extra finding fails the test. `expected.json` may also give any other finding fields to check. `allowed` is compared exactly, and must be empty when `expected.json` does not give it, so an unexpected allowance fails the test. For exit 2 the test requires empty stdout and the expected error on stderr.
- **No repo:** fixture 43 sets a flag in `expected.json` to copy `base/` without creating a git repo.
- **No common ancestor:** fixture 46 sets a flag to commit `head/` on a branch with its own root commit.
- **No commits:** fixture 47 sets a flag to create the git repo and copy `base/` into it without committing anything. `head/` is not used.
- **No git:** fixture 48 sets a flag to run the CLI with a `PATH` that does not contain git. The repo is built normally first, and the CLI is started by the full path to Node, so only git is missing.
- **File names:** fixture sources end in `.txt` (`sum.test.ts.txt`), removed when the repo is built. Otherwise the test runner would collect them, and testdiff run on its own repo would report them.
- **Isolation:** global and system git config are disabled, and the author, dates and default branch are fixed.
- **Renames:** files in fixtures 8 and 28 must be long enough to stay above git's 50% similarity.

Fixtures prove behaviour end to end. `parse`, `match` and `rules` also get unit tests for rules without a fixture, such as duplicate titles, each kind of literal, A5-A8 in section 5, and tests disabled at both the base and HEAD.

## 4. Decisions

All accepted on 2026-12-17. The options stay here as the reason for each choice.

Versions and support dates were checked on 2026-12-17 in the npm registry, the Node release schedule and project documentation.

### D1. Parser

| Option | For | Against |
|---|---|---|
| `@babel/parser` 8.1.8 | Documented API. Plain JavaScript with one direct dependency. Throws on invalid code by default, which maps directly to `parse-failure` | Separate implementation of TypeScript syntax, so new syntax may arrive later. Requires Node `^22.18.0 \|\| >=24.11.0` |
| TypeScript 7 API | The official parser | The package root exports only the version. The API is under `./unstable/*`, the project README lists it as "not ready", and the documented example needs a project and a virtual file system |
| TypeScript 6 API | The official parser with the established compiler API | Ties testdiff to the previous major version. `parseDiagnostics` on a source file is marked internal, so syntax errors need a longer route |
| `oxc-parser` 0.163.0 | Native parser, built for speed | Version 0.x. Platform-specific binaries, with a documented npm install bug before npm 11.3.0 |

**Decision:** `@babel/parser`.

### D2. Calling git

| Option | For | Against |
|---|---|---|
| `child_process`, synchronous | No dependency. Full control over flags and NUL-separated output. No promises to forget | We parse git output ourselves. Files are read one after another |
| `child_process`, asynchronous | Same, and can read files in parallel | More complex, with no proven need |
| `simple-git` 4.3.0 | Ready-made wrapper | Five direct dependencies for a handful of commands |

**Decision:** synchronous `child_process`, always with an argument array and no shell. The base ref is user input, so it goes after `--end-of-options`.

### D3. Node, package manager, test runner

| Subject | Options | Decision |
|---|---|---|
| Node | `^22.18.0 \|\| >=24.11.0`: widest range Babel 8 allows, but 22 ends 2027-04-30. `>=24.11.0`: supported until 2028-04-30, but the current machine has 22.22.3 | `^22.18.0 \|\| >=24.11.0`, dropping 22 when its support ends |
| Package manager | npm: comes with Node. pnpm: stricter about undeclared dependencies, but one more tool to install | npm |
| Test runner | Vitest 5.1.2: reads TypeScript, and its own syntax is what testdiff checks, so testdiff can check its own tests. `node:test`: no dependency, but its assertions are not `expect()`, so testdiff could not check them | Vitest |

### D4. Lint and type checking

| Option | For | Against |
|---|---|---|
| TypeScript 7 and Biome | Current compiler. One lint and format tool | Fewer type-aware rules than typescript-eslint (not verified) |
| TypeScript 6, ESLint and typescript-eslint | Established type-aware rules | typescript-eslint 8.76.0 requires TypeScript below 6.1.0. More packages and configuration |

**Decision:** TypeScript 7 and Biome. Exhaustiveness here comes from the compiler, and synchronous code removes the main need for type-aware lint. Enable `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns` and `noFallthroughCasesInSwitch`, and treat lint warnings as errors. Module boundaries are enforced with Biome's `noRestrictedImports`. Object types are declared with `type`, never `interface`, enforced by Biome's `useConsistentTypeDefinitions`.

## 5. Resolved INTENT questions

All answered on 2026-12-17; A7 was extended on 2026-12-18. The rules themselves are in INTENT.md.

| # | Question | Decision |
|---|---|---|
| A1 | Is a disabled test also checked for `expect-count-decreased` and `literal-changed`? | No. Any test that is disabled at HEAD, whether newly disabled or already disabled at the base, is skipped by both |
| A2 | Which `expect` calls count? | Every one written lexically inside the test function, including nested callbacks and helpers defined inside the test |
| A3 | When is a literal changed? | When base and head both have a literal at the same argument position and the two differ |
| A4 | Which errors cover bad arguments and git problems? | `usage-error` and `git-failure`, both exit 2 |
| A5 | How are `describe` blocks matched? | By `describe` chain and title only. Renaming an existing `describe.only` is reported as `only-added`, which is accepted to keep `match` simple |
| A6 | Does an already disabled test trigger `test-disabled` again? | No, neither when switching between `.skip` and `.todo` nor when an enclosing `describe` also becomes `.skip`. The A1 rule covers it too, so it gives no other finding for its expects |
| A7 | Which other forms disable or focus a test? | `{ skip: true }`, `{ todo: true }` and `{ only: true }` do and resolve to the `skip`, `todo` and `only` modifiers. `skipIf` and `runIf` stay out of scope (extended on 2026-12-18) |
| A8 | How are computed titles matched? | By source text with whitespace and comments ignored, as for `expect(...)` arguments. Duplicates pair in source order |
| A9 | Does `expect.soft(...)` count as an `expect` call? | Yes. `expect.soft(x)` is treated the same as `expect(x)`, so switching between them is neither a removed nor an unmatched expect |
| A10 | Is a removed test that was `skip` or `todo` at the base reported as `test-deleted`? | Yes. INTENT has no exception: removing a disabled test still removes a test |

## 6. Known limitations

Each item states the behaviour in one sentence. In Step 4 (2026-12-20), testdiff ran over the full history of testdiff and serbian-validators-mcp without an exit 2, and a text search of the serbian-validators-mcp tests found none of these patterns. Not searched: duplicate test titles, identical non-function callbacks, very deep nesting, `safe.directory`, and literal versus computed titles.

- Tests written through a custom test function, such as `const myTest = test.extend(...)` then `myTest(...)`, are not recognised.
- Renamed imports, such as `import { test as t }`, are not recognised; neither is a computed property such as `it["skip"]`.
- A local function or variable named `it`, `test` or `describe` that is not the test framework's is still treated as a test function.
- `it.skipIf(cond).each(table)(...)` is not a test, because a curried property must be last in the chain.
- A file that mixes legacy-only decorators, such as parameter decorators, with the standard `export @dec class` form fails to parse and gives exit 2.
- `expect(x)?.toBe(1)` and `expect(x)!.toBe(1)` give an `absent` matcher, so their literals are never compared.
- `it("name")` and `it(name)` get the same title, because literal and computed titles share one string.
- Two tests whose callback is the same non-function expression, such as `it("a", helper)` and `it("b", helper)`, have the same fingerprint, so replacing one with the other counts as a rename.
- `testName` is not unique: titles that contain ` > ` or duplicate titles give the same name. The v0.2 allow file matches deletions by this name.
- Nested expressions a few hundred levels deep can exceed the stack, for example about 450 nested parentheses or 1500 chained additions on one machine, and are then reported as a parse failure on line 1.
- A file name such as `foo.test.d.ts` matches the test file pattern and is treated as a test file.
- A test file that becomes a symlink is read as the text of the link's target path, not as the target's code.
- A repository that git refuses to open, for example because of `safe.directory` ownership checks, is reported as `not-a-git-repo`.
- The minimum git version is not determined: `rev-parse` with `--end-of-options` works on git 2.34 and later; older versions are untested.

## 7. v0.2: allow mechanism

Decided on 2026-12-20. The rules themselves are in INTENT.md. This section lists under "Changes to sections 1 and 2" what v0.2 changes there; everything else in sections 1-3 stays.

### Module `allow`

A seventh module. It takes the findings from `rules`, the markers from `parse` and the text of `.testdiff-allow`, and returns the findings that are not allowed and the allowed ones. It has no I/O. `cli` calls it after `rules` and before `report`. It imports types only from `rules` and `match`, and only `cli` imports it. Biome's `noRestrictedImports` enforces both directions.

```text
         |  rules                  -> findings
         |  git.readOptionalFile   -> .testdiff-allow at the merge-base and at HEAD
         |  allow.applyAllows      -> findings that are not allowed + allowed findings
         |  report.buildReport     -> report
```

`.testdiff-allow` is read on every run, even when no test file changed, because a new entry without a reason must still fail the run.

`applyAllows(findings, files, baseAllowFile, headAllowFile)` applies the markers first, then the allow file to the findings the markers did not allow. Markers and entries cover disjoint kinds, so the order does not change the result. The module also exports `ALLOW_FILE_PATH`, which `cli` uses to read the file, and the steps it is built from: `parseAllowFile`, `applyAllowFile` and `applyMarkers`.

### Markers

- **Source:** the parser's comment list. A marker is a `//` line comment whose text, after leading whitespace, starts with `testdiff-allow:`. Text inside a string is not a comment, so it is never a marker. Block comments, including `{/* */}` in JSX, are not markers.
- **Reason:** the text after the colon, trimmed. Empty after trimming means no reason. A second comment line below is not part of the reason.
- **Own line or trailing:** a marker is on its own line when only whitespace precedes it on that line; otherwise it is trailing.
- **Line rule:** a marker covers a finding whose `line` is `L` when it is a trailing comment on line `L`, or an own-line comment on line `L - 1`. A trailing comment on line `L - 1` covers only line `L - 1`.
- **Test rule:** a marker that covers a test's start line by the line rule also covers every finding whose `line` lies in that test's span, from its start line to its `endLine`, in the head file. Coverage is by span, never by `testName`, because `testName` is not unique.
- **`describe`:** a marker on or above a `describe` covers only the findings on that `describe`'s line, that is `test-disabled` with `appliedTo: "describe"`. It does not cover findings inside the tests of that `describe`, and a marker above a test does not cover a `test-disabled` that comes from its `describe`.
- **Multi-line `expect`:** covered only by a marker on or above its first line, the line that `literal-changed` reports.
- **Kinds:** a marker never covers `file-deleted`, `test-deleted` or `only-added`.
- **Several markers:** when more than one marker covers a finding, its reason and source come from the first of: a trailing marker on its line, an own-line marker on the line above, then by the test rule a trailing marker on the test's start line, an own-line marker above the test.

### Allow file

- **Normalising:** a leading UTF-8 BOM is removed, then a trailing `\r` and trailing whitespace on each line. A line that is then empty is ignored.
- **Syntax:** `<path> <reason>` or `<path> [<test name>] <reason>`. The path ends at the first space. The test name starts with `[` right after the path and its single space, and ends at the first `]` that is followed by a space or the end of the line. A `[` without such a `]` is part of the reason. Leading whitespace is kept, so an indented line matches nothing: indented with spaces its path is empty, indented with a tab the tab is part of its path.
- **Matching:** the path is compared with the finding's `path` and the test name with its `testName`, both exactly. For a `test-deleted` in a renamed file, that is the path at HEAD, not `basePath`; for `file-deleted` it is the path at the merge-base, as in the report.
- **Kinds:** a path-only entry covers only `file-deleted`; an entry with a test name covers only `test-deleted`.
- **One deletion per entry:** each counted entry allows at most one finding. Entries, in file order, take matching findings in report order. `cli` passes the findings in the order `rules` returns them; for deletions with the same path and test name that is base source order, which is also report order, because the report breaks such ties by `baseLine`. `test/cli-allow.test.ts` pins this.

### New or old

A marker or entry counts only if its text is new. A marker is old when a marker with identical text existed anywhere in the paired base file, which is the old path for a renamed file; in an added test file every marker is new. An entry is old when an identical entry existed anywhere in the base `.testdiff-allow`. Text means the comment's text after `//`, trimmed, for a marker, so `//testdiff-allow: x` and `// testdiff-allow: x` are the same text, and the normalised line for an entry.

A rule that pairs identical texts one to one in source order was rejected, because an unchanged old marker can then count as new. Example: at the base, `// testdiff-allow: intentional` stands above test A. The branch changes a literal in A and adds the same text above test C, earlier in the file. Source order pairs C's copy with the base marker, so A's old marker counts as new and allows A's new finding.

The cost: a new marker or entry that repeats an old text exactly does not count, and the author has to write a different reason.

### Missing reason

Every new marker or entry without a reason gives `allow-missing-reason`, even when it matches no finding, and it allows nothing: the original finding stays in `findings` next to the `allow-missing-reason`. `allow-missing-reason` itself can never be allowed.

### Changes to sections 1 and 2

- **Modules:** `allow` joins the table in section 1.
- **parse:** `TestFile` gains `markers`, and `TestCase` gains `endLine`, the last line of its call.

```ts
type Marker = {
  readonly line: number;
  /** The comment's text after `//`, trimmed. */
  readonly text: string;
  readonly reason: string | undefined;
  readonly ownLine: boolean;
};
```

- **git:** `readOptionalFile` takes the same arguments as `readFile` and returns `undefined` when the path does not exist at that commit or is not a file, such as a directory or a submodule. A symlink gives the text of its target path, as for test files in section 6. Any other git failure throws, which `cli` reports as exit 2, the same as `readFile`.
- **rules and Finding:** `rules` keeps producing the six v0.1 kinds, and `Rules` is mapped over those kinds only. Mapped over every `Finding` kind, it would require a rule for `allow-missing-reason`.

```ts
type RuleFinding =
  | FileDeleted
  | TestDeleted
  | TestDisabled
  | OnlyAdded
  | ExpectCountDecreased
  | LiteralChanged;

type AllowMissingReason = {
  readonly kind: "allow-missing-reason";
  /** The test file, or `.testdiff-allow`. */
  readonly path: string;
  readonly line: number;
  readonly source: "marker" | "allow-file";
};

type Finding = RuleFinding | AllowMissingReason;

type Rules = {
  readonly [K in RuleFinding["kind"]]: (files: readonly MatchedFile[]) => readonly FindingOf<K>[];
};

type AllowSource =
  | { readonly type: "marker"; readonly path: string; readonly line: number }
  | { readonly type: "allow-file"; readonly line: number };

type AllowedFinding = {
  /** `allow-missing-reason` can never be allowed. */
  readonly finding: RuleFinding;
  /** Never empty. */
  readonly reason: string;
  readonly source: AllowSource;
};

type Report<F extends readonly Finding[] = readonly Finding[]> = {
  readonly schemaVersion: 1;
  readonly base: { readonly ref: string; readonly mergeBase: string };
  readonly head: { readonly commit: string };
  readonly findings: F;
  readonly allowed: readonly AllowedFinding[];
};
```

- **Report:** `allowed` is always present, empty when nothing is allowed, and sorted by its `finding` with the same order as `findings`. In `findings`, `allow-missing-reason` sorts like every other finding: by `path`, then `line`, then `kind`. Two of them never share `path` and `line`, because a line holds at most one line comment and the allow file has one entry per line, so the order is fully determined.
- **Exit code:** `ReportOutcome` keeps `clean` and `findings`. Exit 0 when `findings` is empty, whatever `allowed` holds, so `ExitCodes` does not change.

New report fields:

| Field | Meaning |
|---|---|
| `allowed` | Allowed findings, each with `finding`, `reason` and `source` |
| `source` | In `allowed`: the marker's path and line, or the allow file line. In `allow-missing-reason`: `marker` or `allow-file` |
| `reason` | The reason text, trimmed |

### Limitations

- Paths with spaces and test names containing `] ` cannot be written in the allow file, and a path-only reason that starts with `[` is read as a test name.
- A new marker without a reason whose text already existed in the base file is not reported as `allow-missing-reason`. It allows nothing either way.
- An entry that matches no finding is silent. The deletion it was meant for stays in `findings`, so the run still fails.
- A `.testdiff-allow` that is a symlink is read as the text of its target path, never as the target file's entries. When the symlink is new and the target path has no space, that text is an entry without a reason, so the run gives `allow-missing-reason` and exits 1.

### Tests

- Fixtures 9-13 and 15-23, and the test that locks the fixture set covers all 49. Every fixture that exits 0 or 1 also checks `allowed` (section 3).
- Unit tests for every rule in this section, with the rejected pairing example above as a regression test.
