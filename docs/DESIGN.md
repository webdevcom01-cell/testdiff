# testdiff: design for v0.1

Implements the v0.1 part of [INTENT.md](INTENT.md). Section 4 records the tool decisions, and section 5 records the resolved INTENT questions.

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
- One predicate in `rules` decides whether a test is disabled, directly or through an enclosing `describe`. `expect-count-decreased` and `literal-changed` skip any test that is disabled at HEAD. `test-disabled` reports a test that is disabled at HEAD but was not at the base.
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

Each function returns only the errors it can produce. No module throws across its boundary; a parser that throws is caught inside `parse`.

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
- **Options:** `{ skip: true }`, `{ only: true }` and `{ todo: true }` among the arguments are `skip`, `only` and `todo` modifiers.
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

/** A test without a callback, such as `it.todo("...")`, cannot hold expects. */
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
- **`describe.todo`:** disables the tests inside it like `describe.skip`.
- **`only-added`, own modifier:** compares a node's own `only` modifier at head and base.
- **`only-added`, inside `describe.only`:** tests inside a `describe.only` are not reported separately.
- **`only-added`, renamed `describe`:** a renamed `describe` counts as new (A5), and so does every `describe` nested inside it, because their keys change too. A test keeps its pairing through the rename step, so an existing `it.only` inside a renamed `describe` is not reported.
- **`expect-count-decreased`, disabled tests:** a test disabled at HEAD is skipped through `disabledBy` (A1).
- **`expect-count-decreased`, `absent` body:** an `absent` body counts as 0 expects, so a test that loses its callback and is not disabled is reported.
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
| `args` | CLI arguments | No |
| `errorKind` | Expected tool error kind on stderr | For exit 2 |
| `errorReason` | Expected `git-failure` reason on stderr | No |
| `setup` | Flags: `noRepo` (43), `orphanHead` (46), `noCommits` (47), `noGit` (48) | No |

- **Run:** a script creates a temporary repo, commits `base/`, creates a branch, commits `head/` with `--allow-empty`, and applies the optional steps: `main-later/` is committed on `main` after the head commit, and `uncommitted/` is written to the working tree without staging. The test then runs the built CLI as a separate process.
- **Assertions:** exit code and the exact list of finding kinds, so an extra finding fails the test. `expected.json` may also give any other finding fields to check. For exit 2 the test requires empty stdout and the expected error on stderr.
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

**Decision:** TypeScript 7 and Biome. Exhaustiveness here comes from the compiler, and synchronous code removes the main need for type-aware lint. Enable `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns` and `noFallthroughCasesInSwitch`, and treat lint warnings as errors. Module boundaries are enforced with Biome's `noRestrictedImports`.

## 5. Resolved INTENT questions

All answered on 2026-12-17. The rules themselves are in INTENT.md.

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
