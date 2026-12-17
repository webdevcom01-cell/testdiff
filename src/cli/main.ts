#!/usr/bin/env node
import { describeError, exitCodes, run } from "./index.js";

// Node exits with 1 on an uncaught exception, which would be read as "findings".
process.on("uncaughtException", (error) => {
  process.exitCode = exitCodes["tool-error"];
  process.stderr.write(`testdiff: unexpected error: ${error.message}\n`);
});

const outcome = run(process.argv.slice(2), process.cwd());
process.exitCode = exitCodes[outcome.type];
if (outcome.type === "tool-error") {
  process.stderr.write(`testdiff: ${describeError(outcome.error.kind, outcome.error)}\n`);
} else {
  process.stdout.write(`${JSON.stringify(outcome.report, null, 2)}\n`);
}
