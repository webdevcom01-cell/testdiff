---
name: verify-testdiff
description: "Verify a testdiff change with evidence: typecheck, lint, all unit and fixture tests, then run testdiff on this repository against an explicit base ref. Use before claiming any testdiff change is done. Runs in a forked subagent that creates, edits and deletes no file and never commits, fetches or redirects output."
argument-hint: "[base-ref, default origin/main]"
context: fork
agent: verifier
background: false
disallowed-tools: Write Edit NotebookEdit
---

# verify-testdiff

Base ref given by the user: "$ARGUMENTS". If it is empty, use origin/main. Always pass the base explicitly as `--base "<ref>"`.

Hard rules. Breaking any of them makes the verdict FAIL:
- Run exactly the commands below, in this order, each in its own Bash call, one at a time. Never run two commands in parallel and never start a command before the previous one has finished.
- Run every command in the form `<command>; echo "exit=$?"` and nothing else: no other `&&`, `;` or `|`, no `>`, `>>`, `2>` or `tee`, no temporary files, no extra commands.
- Do not create, edit, delete or move any file, inside or outside the repository. Do not commit, push, fetch, checkout, stash or reset.
- Do not fix anything you find. Report it.
- If the harness saves a command's output to a file because it is too long, read that file with the Read tool, using offset and limit if needed. This is the only allowed use of Read and is not a deviation. Never use wc, head, tail, grep or cat for it.
- Run all three Doctor commands. If any of them fails, skip Drive and still write Evidence.

## 1. Launch: record the starting state

- `git rev-parse --abbrev-ref HEAD`
- `git rev-parse HEAD`
- `git status --short`, and keep its output as START_STATUS
- `node --version`

## 2. Doctor: build and test health

- `npm run typecheck`
- `npm run lint`
- `npm test`, which builds dist/ and runs all unit and fixture tests. Record the "Test Files" and "Tests" summary lines.

## 3. Drive: testdiff on this repository

- `node dist/cli/main.js --base "<base>"`

Record its full output and exit code. The JSON report goes to stdout; an error is one line starting with "testdiff:". Do not try to separate stdout from stderr. Exit codes: 0 no findings, 1 findings, 2 tool error.
testdiff compares committed content only. If START_STATUS was not empty, uncommitted changes were not checked.

## 4. Evidence: report

Only after Drive has finished or was skipped, run `git status --short` once more. It must equal START_STATUS; if it differs, say so first.

Your final message is the only thing returned to the main conversation, so it must be the complete Evidence report:
- Commands run: every Bash command you ran, verbatim, in order
- a table: phase | command | exit code | key output line
- the full testdiff output
- the base ref used and the mergeBase from the testdiff output; this skill never fetches, so a remote-tracking base such as origin/main may be behind GitHub
- whether uncommitted changes existed
- Deviations: every hard rule you broke, or "none"
- Verdict: PASS only if every command exited 0 and Deviations is "none". Otherwise FAIL, naming the first failing command or the first deviation.

Never write PASS without the pasted output that proves it.
