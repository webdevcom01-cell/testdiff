// PreToolUse hook for Bash: before a `git commit` in this repository,
// run typecheck, lint and tests. Exit 0 lets the command run; exit 2 blocks it.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

function block(message) {
  const line = `commit-gate: ${message}\n`;
  process.stderr.write(line);
  process.exit(2);
}

// Returns the -C directory of the first `git ... commit` segment ("." when there is none),
// or null when the command contains no git commit.
function commitTarget(command) {
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean);
    while (tokens.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
    if (tokens[0] !== "git") continue;
    let dir = ".";
    for (let i = 1; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token === "-C") {
        dir = (tokens[i + 1] ?? ".").replace(/^["']|["']$/g, "");
        i += 1;
      } else if (token === "-c") {
        i += 1;
      } else if (!token.startsWith("-")) {
        if (token === "commit") return dir;
        break;
      }
    }
  }
  return null;
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  block("could not read the hook input, so this command is blocked.");
}

const command = input?.tool_input?.command;
if (typeof command !== "string") process.exit(0);

const target = commitTarget(command);
if (target === null) process.exit(0);

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const base = typeof input.cwd === "string" ? input.cwd : projectDir;
const relative = path.relative(projectDir, path.resolve(base, target));
if (relative.startsWith("..") || path.isAbsolute(relative)) process.exit(0);

for (const script of ["typecheck", "lint", "test"]) {
  const result = spawnSync("npm", ["run", script], {
    cwd: projectDir,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const name = `npm run ${script}`;
  if (result.error) block(name + " could not start: " + result.error.message);
  if (result.status !== 0) {
    const tail = `${result.stdout}${result.stderr}`
      .split("\n")
      .filter((line) => !line.includes("couldn't create cache file"))
      .slice(-60)
      .join("\n");
    block(name + " failed with exit " + result.status + ", so the commit is blocked.\n" + tail);
  }
}
process.exit(0);
