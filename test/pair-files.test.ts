import { expect, test } from "vitest";
import { pairFiles } from "../src/match/index.js";
import type { RepoPath } from "../src/shared/types.js";

const path = (value: string) => value as RepoPath;

test("each kind of change becomes the matching file pair", () => {
  const pairs = pairFiles({
    added: [path("added.test.ts")],
    deleted: [path("deleted.test.ts")],
    modified: [path("modified.test.ts")],
    renamed: [{ from: path("old.test.ts"), to: path("new.test.ts") }],
  });

  expect(pairs).toHaveLength(4);
  expect(pairs).toContainEqual({ state: "added", headPath: "added.test.ts" });
  expect(pairs).toContainEqual({ state: "deleted", basePath: "deleted.test.ts" });
  expect(pairs).toContainEqual({
    state: "compared",
    basePath: "modified.test.ts",
    headPath: "modified.test.ts",
  });
  expect(pairs).toContainEqual({
    state: "compared",
    basePath: "old.test.ts",
    headPath: "new.test.ts",
  });
});

test("no changes give no pairs", () => {
  expect(pairFiles({ added: [], deleted: [], modified: [], renamed: [] })).toEqual([]);
});
