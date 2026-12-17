import type { Finding } from "../rules/index.js";
import type { NonEmpty } from "../shared/types.js";

export type Report<F extends readonly Finding[] = readonly Finding[]> = {
  readonly schemaVersion: 1;
  readonly base: { readonly ref: string; readonly mergeBase: string };
  readonly head: { readonly commit: string };
  readonly findings: F;
};

export type ReportOutcome =
  | { readonly type: "clean"; readonly report: Report<readonly []> }
  | { readonly type: "findings"; readonly report: Report<NonEmpty<Finding>> };
