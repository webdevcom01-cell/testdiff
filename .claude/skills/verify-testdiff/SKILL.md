---
name: verify-testdiff
description: "Verify a testdiff change with evidence: typecheck, lint, all unit and fixture tests, then run testdiff on this repository against an explicit base ref. Use before claiming any testdiff change is done. Changes no tracked file: never edits, commits, fetches or deletes."
argument-hint: "[base-ref, default origin/main]"
---

# verify-testdiff

Base ref given by the user: "$ARGUMENTS". If it is empty, use origin/main. Always pass the base explicitly as `--base "<ref>"`.

Hard rules:
- Run only the commands below, in this order.
- Do not edit, create, delete or move any file. Do not commit, push, fetch, checkout, stash or reset.
- Do not fix anything you find. Report it.
- Run all three Doctor commands. If any of them fails, skip Drive and still write Evidence.

## 1. Launch: record the starting state

- `git rev-parse --abbrev-ref HEAD`
- `git rev-parse HEAD`
- `git status --short` and keep its output as START_STATUS
- `node --version`

## 2. Doctor: build and test health

Run each command and record its exit code:

- `npm run typecheck`
- `npm run lint`
- `npm test`, which builds dist/ and runs all unit and fixture tests. Record the "Test Files" and "Tests" summary lines.

## 3. Drive: testdiff on this repository

- `node dist/cli/main.js --base "<base>"`

Record stdout, stderr and the exit code. Exit codes: 0 no findings, 1 findings, 2 tool error.
testdiff compares committed content only. If START_STATUS was not empty, uncommitted changes were not checked.

## 4. Evidence: report

Run `git status --short` again. It must equal START_STATUS; if it differs, say so first.

Then reply with:
- a table: phase | command | exit code | key output line
- the full testdiff stdout and stderr
- the base ref used and the mergeBase from the testdiff output; this skill never fetches, so a remote-tracking base such as origin/main may be behind GitHub
- whether uncommitted changes existed
- Verdict: PASS only if every command exited 0. Otherwise FAIL, naming the first failing command.

Never write PASS without the pasted output that proves it.
