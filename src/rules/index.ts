import type { MatchedFile } from "../match/index.js";

export type Finding =
  FileDeleted | TestDeleted | TestDisabled | OnlyAdded | ExpectCountDecreased | LiteralChanged;

export type FileDeleted = {
  readonly kind: "file-deleted";
  readonly path: string;
};

export type TestDeleted = {
  readonly kind: "test-deleted";
  readonly path: string;
  readonly testName: string;
  readonly basePath: string;
  readonly baseLine: number;
};

export type TestDisabled = {
  readonly kind: "test-disabled";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly modifier: "skip" | "todo";
  readonly appliedTo: "test" | "describe";
};

export type OnlyAdded = {
  readonly kind: "only-added";
  readonly path: string;
  readonly line: number;
  readonly target: { readonly type: "test" | "describe"; readonly name: string };
};

export type ExpectCountDecreased = {
  readonly kind: "expect-count-decreased";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly baseCount: number;
  readonly headCount: number;
};

export type LiteralChanged = {
  readonly kind: "literal-changed";
  readonly path: string;
  readonly line: number;
  readonly testName: string;
  readonly matcher: string;
  readonly baseExpected: string;
  readonly headExpected: string;
};

export type FindingKind = Finding["kind"];
export type FindingOf<K extends FindingKind> = Extract<Finding, { readonly kind: K }>;

/** A finding kind without a rule, or a rule returning the wrong kind, fails to compile. */
export type Rules = {
  readonly [K in FindingKind]: (files: readonly MatchedFile[]) => readonly FindingOf<K>[];
};

// Stubs: every rule except `file-deleted` reports nothing until it is implemented.
export const rules: Rules = {
  "file-deleted": findDeletedFiles,
  "test-deleted": () => [],
  "test-disabled": () => [],
  "only-added": () => [],
  "expect-count-decreased": () => [],
  "literal-changed": () => [],
};

function findDeletedFiles(files: readonly MatchedFile[]): readonly FileDeleted[] {
  return files
    .filter((file) => file.state === "deleted")
    .map((file) => ({ kind: "file-deleted", path: file.basePath }));
}
