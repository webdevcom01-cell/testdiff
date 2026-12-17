import type { BadRef, GitFailure, NotAGitRepo } from "../git/index.js";
import type { ParseFailure } from "../parse/index.js";
import type { ReportOutcome } from "../report/index.js";

export type UsageError = { readonly kind: "usage-error"; readonly argument: string };

export type ToolError = NotAGitRepo | BadRef | ParseFailure | UsageError | GitFailure;

export type Outcome = ReportOutcome | { readonly type: "tool-error"; readonly error: ToolError };

/** A new outcome type without an exit code fails to compile. */
export type ExitCodes = {
  readonly [T in Outcome["type"]]: { clean: 0; findings: 1; "tool-error": 2 }[T];
};

/** A new tool error without a message fails to compile. */
export type ErrorMessages = {
  readonly [K in ToolError["kind"]]: (error: Extract<ToolError, { readonly kind: K }>) => string;
};

export type Options = { readonly baseRef: string };

export const exitCodes: ExitCodes = { clean: 0, findings: 1, "tool-error": 2 };

export const errorMessages: ErrorMessages = {
  "not-a-git-repo": (error) => `not a git repository: ${error.directory}`,
  "bad-ref": (error) => `unknown base ref: ${error.ref}`,
  "parse-failure": (error) =>
    `cannot parse ${error.path}:${error.line} (${error.side}): ${error.message}`,
  "usage-error": (error) => `invalid argument: ${error.argument}`,
  "git-failure": (error) => `git failed: ${error.reason}`,
};
