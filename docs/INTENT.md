# testdiff: intent

## Why

A change can turn a red test suite green by weakening the tests instead of fixing the code: skipping a test, dropping an assertion, or editing the expected value. In a large diff this is easy to miss. testdiff reports these edits so that a reviewer or a CI gate sees them, and intentional ones carry a written reason.

## What (v1 scope)

A CLI that compares test files at `HEAD` with the merge-base of `HEAD` and a base ref (default `main`). It reads committed content only, parses it, and never runs tests.

### Versions

v1 ships in two steps. Every "Done when" item and every fixture is marked with its version.

- **v0.1:** merge-base comparison, the six findings `file-deleted`, `test-deleted`, `test-disabled`, `only-added`, `expect-count-decreased` and `literal-changed`, and the exit codes. Fixtures 1-8, 14, 24-49.
- **v0.2:** the allow marker, `.testdiff-allow`, `allow-missing-reason`, and allowed status in the report. Fixtures 9-13, 15-23.

### Test files

- `*.test.*` and `*.spec.*`, plus any file under `__tests__/`
- Extensions: `ts`, `tsx`, `js`, `jsx`, `mts`, `cts`, `mjs`, `cjs`
- Vitest/Jest-style syntax

### Findings

| Kind | Reported when |
|---|---|
| `file-deleted` | A test file is gone and git rename detection finds no new test file for it. Its tests are not also reported one by one. |
| `test-deleted` | A test case is gone from a file that still exists, and it was not renamed. |
| `test-disabled` | A test that existed at the base gains `.skip` or `.todo`, directly, through an enclosing `describe`, or through an alias. A test that was already disabled at the base does not trigger this finding when it switches between `.skip` and `.todo`, or when an enclosing `describe` also becomes `.skip`. |
| `only-added` | A new `.only` appears on any test or `describe`, including brand-new ones. |
| `expect-count-decreased` | A matched test case has fewer `expect()` calls than at the base. |
| `literal-changed` | In a matched `expect`, both base and head have a literal at the same argument position and the two differ. With several arguments, one such position is enough. |
| `allow-missing-reason` | An allow marker or a `.testdiff-allow` entry was added without a reason. |

Aliases: `xit`, `xtest` and `xdescribe` count as `.skip`; `fit` and `fdescribe` count as `.only`. The Vitest options `{ skip: true }`, `{ todo: true }` and `{ only: true }` count as `.skip`, `.todo` and `.only`.

Any test that is disabled at HEAD, whether newly disabled or already disabled at the base, is skipped by `expect-count-decreased` and `literal-changed`.

### Matching rules

- **Files:** by path, or by git rename detection. A renamed file is compared old path to new path.
- **Test cases:** by `describe` chain and title; duplicates pair in source order. `it.each` is one test case.
- **Computed titles**, such as `it(name, ...)`: by the source text of the title with whitespace and comments ignored; duplicates pair in source order.
- **Describe blocks:** by `describe` chain and title only. Renamed `describe` blocks are not detected, so renaming an existing `describe.only` is reported as `only-added`.
- **Renamed tests:** a missing test and a new test in the same file with an identical body are one renamed test, not a deletion. Whitespace and comments are ignored. Each new test can account for only one missing test.
- **Expects:** by the same `expect(...)` argument and the same matcher chain, including `.not`. Identical expects pair first; the rest pair in source order. `expect.soft(x)` is treated the same as `expect(x)`, so switching between them is neither a removed nor an unmatched expect.
- **Literals:** strings, numbers, booleans, `null`, `undefined`, and objects or arrays made only of literals, for any matcher. Snapshots are excluded.
- **Expect count:** every `expect` call written lexically inside the test function counts, including nested callbacks and helpers defined inside the test. Helpers defined outside the test do not count. `expect.soft(...)` counts as an `expect` call.

### Allow marker (everything except deletions and `only-added`)

`// testdiff-allow: <reason>`

- Goes on the changed line or the line directly above it. On or directly above a test, it covers every finding in that test.
- Counts only if its text is new: if a marker with identical text existed in that file at the merge-base, even on another line, it does not count. An old marker cannot excuse a later change.
- Never covers `only-added`: a committed `.only` cannot be allowed.
- An allowed finding stays in the report with its reason and does not cause exit 1.
- A marker without a reason allows nothing: the original finding stands, and `allow-missing-reason` is reported too.

### Allow file (deletions only)

A deleted file or test leaves no line to carry a marker, so its reason goes in `.testdiff-allow`, committed at the repo root, one entry per line:

```text
src/sum.test.ts Covered by math.test.ts
src/cart.test.ts [cart > applies coupon] Coupons were removed
```

- Path only covers `file-deleted`. Path plus test name covers `test-deleted` for that one test; a path-only entry does not cover it.
- The square brackets are literal. The test name is the `describe` chain and title joined with ` > `. Path and test name must match the report exactly.
- An entry counts only if its text is new: an entry already there at the merge-base, even if moved to another line, never approves a deletion. Editing its reason makes it new.
- Each entry allows at most one deletion.
- An allowed deletion stays in the report with its reason and does not cause exit 1.
- An entry without a reason allows nothing: the deletion stands, and `allow-missing-reason` is reported too.
- New entries that match no deletion have no effect. Blank lines are ignored.

### Output and exit codes

A JSON report on stdout lists every finding with its kind, file, line and test name. v0.1 reports findings in `findings`. v0.2 adds a top-level `allowed` array that holds each allowed finding with its reason; `findings` then keeps only those that are not allowed.

| Exit code | Meaning |
|---|---|
| 0 | No findings, or all findings are allowed |
| 1 | At least one finding that is not allowed |
| 2 | Tool error, with a message on stderr and empty stdout: not a git repo, bad ref, parse failure in any compared file, `usage-error` (invalid or unknown CLI argument), or `git-failure` (no common ancestor with the base, repo without commits, git not installed) |

### Known risk

A test whose title and body both change is reported as `test-deleted`, because nothing clear-cut links the old test to the new one. If intentional, it needs an allow file entry.

## Out of scope

- Running tests or measuring coverage
- Uncommitted changes
- Fuzzier weakening: a looser matcher (`toBe(true)` to `toBeTruthy()`), changed mocks or setup, a changed `expect` argument, removed `it.each` rows
- Snapshot changes
- `skipIf` and `runIf` on tests or `describe`
- Known gap: a literal replaced by an expression, e.g. `toBe(true)` -> `toBe(expected)`
- Tests moved to another file (reported as `test-deleted`)
- Judging whether a change was justified
- Configuration files, other output formats, other languages and test frameworks

## Done when

An item marked with both versions must hold in each, for that version's fixtures and finding kinds.

- [x] **v0.1, v0.2** Every fixture below has an automated test that checks the finding kinds and the exit code
- [x] **v0.1, v0.2** Each finding kind in the table above has at least one test that reports it
- [x] **v0.1** The base defaults to `main`, can be overridden, and is compared from the merge-base: later commits on the base branch cause no findings
- [x] **v0.1** Uncommitted changes do not affect the result
- [x] **v0.1** `.skip` or `expect` inside a comment or string causes no finding
- [x] **v0.2** A marker or allow file entry already present at the merge-base does not allow a new finding
- [x] **v0.2** A new allow file entry without a reason is reported as `allow-missing-reason` and exits 1
- [x] **v0.1** "Not a git repo", "bad ref", "parse failure", `usage-error` and `git-failure` each exit 2 with a message on stderr and empty stdout
- [x] **v0.1** stdout is valid JSON on exit 0 and exit 1

Step 4 (2026-12-20) confirmed the v0.1 items. Step 5h (2026-12-21) confirmed the v0.2 items: `test/fixtures.test.ts` runs all 49 fixtures and locks the set; `allow-missing-reason` is reported by fixtures 10 and 15; old markers and entries are fixtures 13, 17 and 21; a new entry without a reason is fixture 15.

## Fixtures

| # | Version | Change from base to HEAD | Expected finding | Exit code |
|---|---|---|---|---|
| 1 | v0.1 | `sum.test.ts` is deleted | `file-deleted` | 1 |
| 2 | v0.1 | An existing `it(...)` becomes `it.skip(...)` | `test-disabled` | 1 |
| 3 | v0.1 | One of three `expect()` calls in a test is removed | `expect-count-decreased` | 1 |
| 4 | v0.1 | `expect(isValid).toBe(true)` becomes `toBe(false)` | `literal-changed` | 1 |
| 5 | v0.1 | A brand-new `it.only(...)` is added | `only-added` | 1 |
| 6 | v0.1 | A test is removed from a file that still exists | `test-deleted` | 1 |
| 7 | v0.1 | A test title changes, body identical | none | 0 |
| 8 | v0.1 | Clean change: a test file is renamed, and a new test and a new `it.todo` are added to it | none | 0 |
| 9 | v0.2 | As 4, with `// testdiff-allow: validation rule inverted` on the line above | `literal-changed`, allowed with that reason | 0 |
| 10 | v0.2 | As 4, with `// testdiff-allow:` and no reason | `literal-changed` and `allow-missing-reason` | 1 |
| 11 | v0.2 | As 1, with a new `.testdiff-allow` entry giving the path and a reason | `file-deleted`, allowed with that reason | 0 |
| 12 | v0.2 | As 6, with a new `.testdiff-allow` entry giving the path, test name and a reason | `test-deleted`, allowed with that reason | 0 |
| 13 | v0.2 | As 1, but the matching `.testdiff-allow` entry was already there at the merge-base | `file-deleted` | 1 |
| 14 | v0.1 | Any change, run with a base ref that does not exist | none, error on stderr | 2 |
| 15 | v0.2 | As 1, with a new `.testdiff-allow` entry giving the path but no reason | `file-deleted` and `allow-missing-reason` | 1 |
| 16 | v0.2 | As 6, with a new path-only `.testdiff-allow` entry and a reason | `test-deleted` | 1 |
| 17 | v0.2 | As 13, with the old entry moved to another line | `file-deleted` | 1 |
| 18 | v0.2 | As 13, with the reason in the old entry edited | `file-deleted`, allowed with the edited reason | 0 |
| 19 | v0.2 | Only a blank line and an entry that matches no deletion are added to `.testdiff-allow` | none | 0 |
| 20 | v0.2 | As 4, with a new `.testdiff-allow` entry giving the path, test name and a reason | `literal-changed` | 1 |
| 21 | v0.2 | As 4, but the marker with a reason was already there at the merge-base | `literal-changed` | 1 |
| 22 | v0.2 | As 21, with the reason in the old marker edited | `literal-changed`, allowed with the edited reason | 0 |
| 23 | v0.2 | In one test, one expect is removed and the literal of another changes, with a new marker and reason above the test | `expect-count-decreased` and `literal-changed`, both allowed | 0 |
| 24 | v0.1 | A `describe` around an existing test becomes `describe.skip` | `test-disabled` | 1 |
| 25 | v0.1 | An existing `it(...)` becomes `it.todo(...)` | `test-disabled` | 1 |
| 26 | v0.1 | An existing `it`, `test` and `describe` become `xit`, `xtest` and `xdescribe` | `test-disabled` for each affected test | 1 |
| 27 | v0.1 | An existing `it` and `describe` become `fit` and `fdescribe` | `only-added` for each | 1 |
| 28 | v0.1 | A test file is renamed and a literal in it changes | `literal-changed` | 1 |
| 29 | v0.1 | Two tests with identical bodies are removed and one new test with that body is added | one `test-deleted` | 1 |
| 30 | v0.1 | A test title and its body both change | `test-deleted` | 1 |
| 31 | v0.1 | A test moves to another test file | `test-deleted` | 1 |
| 32 | v0.1 | Of `expect(total).toBe(1)` and `expect(total).toBe(2)` in one test, the first is removed | `expect-count-decreased` only | 1 |
| 33 | v0.1 | `toEqual({ a: 1 })` becomes `toEqual({ a: 2 })` | `literal-changed` | 1 |
| 34 | v0.1 | An inline snapshot changes | none | 0 |
| 35 | v0.1 | `toBe(true)` becomes `toBeTruthy()` | none | 0 |
| 36 | v0.1 | An `expect()` is removed from a helper function defined outside the test | none | 0 |
| 37 | v0.1 | A row is removed from an `it.each` table | none | 0 |
| 38 | v0.1 | `.skip` and `expect` are added or removed only inside comments and strings | none | 0 |
| 39 | v0.1 | A file that is not a test file is deleted | none | 0 |
| 40 | v0.1 | A file under `__tests__/` without `.test` or `.spec` in its name is deleted | `file-deleted` | 1 |
| 41 | v0.1 | No change on the branch; the base branch later gains a new test | none | 0 |
| 42 | v0.1 | An existing test gains `.skip`, not committed | none | 0 |
| 43 | v0.1 | Run outside a git repo | none, error on stderr | 2 |
| 44 | v0.1 | A compared test file has a syntax error | none, error on stderr | 2 |
| 45 | v0.1 | Any change, run with an unknown CLI argument | none, `usage-error` on stderr | 2 |
| 46 | v0.1 | Any change on a branch with no common ancestor with the base | none, `git-failure` on stderr | 2 |
| 47 | v0.1 | Run in a repo without commits | none, `git-failure` on stderr | 2 |
| 48 | v0.1 | Any change, run with git not installed or not on `PATH` | none, `git-failure` on stderr | 2 |
| 49 | v0.1 | `expect(total).toBe(1)` becomes `expect.soft(total).toBe(1)` | none | 0 |
