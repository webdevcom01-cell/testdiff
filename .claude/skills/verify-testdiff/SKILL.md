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

Base ref given by the user: "$ARGUMENTS". If it is empty, use origin/main.

Hard rules. Breaking any of them makes the verdict FAIL:
- Run exactly one Bash command, once, exactly as written, with `<base>` replaced by the base ref:
  `node .claude/skills/verify-testdiff/verify.mjs "<base>"; echo "exit=$?"`
- Run no other command. The script runs every check itself, one after another.
- Do not create, edit, delete or move any file, inside or outside the repository. Do not commit, push, fetch, checkout, stash or reset.
- Do not fix anything you find. Report it.
- If the harness saves the output to a file because it is too long, read that file with the Read tool, using offset and limit if needed. This is the only allowed use of Read and is not a deviation.

What the script does, in this order: Launch (`git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`, `git status --short` kept as START_STATUS, `node --version`), Doctor (`npm run typecheck`, `npm run lint`, `npm test`), Drive (`node dist/cli/main.js --base "<base>"`, skipped if a Doctor command failed), Evidence (`git status --short` again). For each it prints `=== <n>. <phase>: <command>`, the output and `exit=<code>`, then a Summary with one line per command, whether the final git status equals START_STATUS, and `Result: PASS` or `Result: FAIL`.

testdiff exit codes: 0 no findings, 1 findings, 2 tool error. testdiff compares committed content only, so uncommitted changes in START_STATUS were not checked. This skill never fetches, so a remote-tracking base such as origin/main may be behind GitHub.

## Evidence: report

Your final message is the only thing returned to the main conversation, so it must be the complete Evidence report, taken from the script's output:
- Command run: the one Bash command, verbatim
- a table: phase | command | exit code | key output line; for npm test the "Test Files" and "Tests" lines
- the full testdiff output
- the base ref used and the mergeBase from the testdiff output
- whether uncommitted changes existed, and whether the final git status equals START_STATUS
- Deviations: every hard rule you broke, or "none"
- Verdict: PASS only if the script printed "Result: PASS", the command ended with exit=0, and Deviations is "none". Otherwise FAIL, naming the first failing command or the first deviation.

Never write PASS without the pasted output that proves it.
