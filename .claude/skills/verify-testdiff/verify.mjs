// Runs the verify-testdiff commands one after another, never in parallel, and prints each
// command, its output and its exit code. Usage: node verify.mjs [base-ref]
// It creates, edits and deletes no file, and never commits, fetches or checks out.
import { spawnSync } from "node:child_process";

const base = process.argv[2] || "origin/main";

const launch = [
  ["git", "rev-parse", "--abbrev-ref", "HEAD"],
  ["git", "rev-parse", "HEAD"],
  ["git", "status", "--short"],
  ["node", "--version"],
];
const doctor = [
  ["npm", "run", "typecheck"],
  ["npm", "run", "lint"],
  ["npm", "test"],
];
const drive = ["node", "dist/cli/main.js", "--base", base];
const evidence = ["git", "status", "--short"];

const results = [];

function run(phase, argv) {
  const [command, ...args] = argv;
  const shown = argv.join(" ");
  process.stdout.write(`\n=== ${results.length + 1}. ${phase}: ${shown}\n`);
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const exitCode = error ? 127 : (status ?? 1);
  process.stdout.write(stdout ?? "");
  process.stdout.write(stderr ?? "");
  if (error) {
    process.stdout.write(`${error.message}\n`);
  }
  process.stdout.write(`exit=${exitCode}\n`);
  results.push({ phase, shown, exitCode });
  return { exitCode, stdout: stdout ?? "" };
}

let startStatus = "";
for (const argv of launch) {
  const { stdout } = run("Launch", argv);
  if (argv[1] === "status") {
    startStatus = stdout;
  }
}
const doctorOk = doctor.map((argv) => run("Doctor", argv).exitCode === 0).every(Boolean);
if (doctorOk) {
  run("Drive", drive);
} else {
  process.stdout.write("\n=== Drive skipped: a Doctor command failed\n");
}
const endStatus = run("Evidence", evidence).stdout;

const failed = results.find(({ exitCode }) => exitCode !== 0);
const statusSame = endStatus === startStatus;
process.stdout.write("\n=== Summary\n");
for (const { phase, shown, exitCode } of results) {
  process.stdout.write(`${phase} | ${shown} | ${exitCode}\n`);
}
process.stdout.write(`Base ref: ${base}\n`);
process.stdout.write(`Final git status equals START_STATUS: ${statusSame ? "yes" : "no"}\n`);
const pass = failed === undefined && doctorOk && statusSame;
const reason = failed
  ? `first failing command: ${failed.shown}`
  : statusSame
    ? "every command exited 0"
    : "git status changed during verification";
process.stdout.write(`Result: ${pass ? "PASS" : "FAIL"} (${reason})\n`);
process.exitCode = pass ? 0 : 1;
