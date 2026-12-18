import type { ChangedTestFiles } from "../git/index.js";
import type {
  DescribeBlock,
  Expect,
  TestBody,
  TestCase,
  TestFile,
  TestNode,
} from "../parse/index.js";
import type { RepoPath } from "../shared/types.js";
import { pairExpects } from "./expects.js";
import { pairInPasses, sameList } from "./pairing.js";

// rules may not import from parse, so the tree types it needs pass through here.
export type { DescribeBlock, TestCase } from "../parse/index.js";

export type FilePair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly headPath: RepoPath }
  | { readonly state: "compared"; readonly basePath: RepoPath; readonly headPath: RepoPath };

/** The same pairs after parsing. A deleted file has no tree. */
export type ParsedPair =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | { readonly state: "added"; readonly head: TestFile }
  | { readonly state: "compared"; readonly base: TestFile; readonly head: TestFile };

export type MatchedFile =
  | { readonly state: "deleted"; readonly basePath: RepoPath }
  | {
      readonly state: "added";
      readonly headPath: RepoPath;
      readonly tests: readonly AddedItem<TestCase>[];
      readonly describes: readonly AddedItem<DescribeBlock>[];
    }
  | {
      readonly state: "compared";
      readonly basePath: RepoPath;
      readonly headPath: RepoPath;
      readonly tests: readonly TestMatch[];
      readonly describes: readonly DescribeMatch[];
    };

/** A test or describe together with its enclosing describes, outermost first. */
export type Located<T> = { readonly node: T; readonly ancestors: readonly DescribeBlock[] };

export type AddedItem<T> = { readonly state: "added"; readonly head: Located<T> };

export type TestMatch =
  | AddedItem<TestCase>
  | { readonly state: "removed"; readonly base: Located<TestCase> }
  | {
      readonly state: "paired";
      readonly base: Located<TestCase>;
      readonly head: Located<TestCase>;
      readonly expectPairs: readonly ExpectPair[];
    };

export type DescribeMatch =
  | AddedItem<DescribeBlock>
  | {
      readonly state: "paired";
      readonly base: Located<DescribeBlock>;
      readonly head: Located<DescribeBlock>;
    };

export type ExpectPair = { readonly base: Expect; readonly head: Expect };

export function pairFiles(changes: ChangedTestFiles): readonly FilePair[] {
  return [
    ...changes.deleted.map((path): FilePair => ({ state: "deleted", basePath: path })),
    ...changes.added.map((path): FilePair => ({ state: "added", headPath: path })),
    ...changes.modified.map(
      (path): FilePair => ({ state: "compared", basePath: path, headPath: path }),
    ),
    ...changes.renamed.map(
      ({ from, to }): FilePair => ({ state: "compared", basePath: from, headPath: to }),
    ),
  ];
}

export function matchFile(pair: ParsedPair): MatchedFile {
  switch (pair.state) {
    case "deleted":
      return pair;
    case "added": {
      const head = locate(pair.head.nodes, []);
      return {
        state: "added",
        headPath: pair.head.path,
        tests: head.tests.map(asAdded),
        describes: head.describes.map(asAdded),
      };
    }
    case "compared": {
      const base = locate(pair.base.nodes, []);
      const head = locate(pair.head.nodes, []);
      return {
        state: "compared",
        basePath: pair.base.path,
        headPath: pair.head.path,
        tests: matchTests(base.tests, head.tests),
        describes: matchDescribes(base.describes, head.describes),
      };
    }
  }
}

type LocatedNodes = {
  readonly tests: readonly Located<TestCase>[];
  readonly describes: readonly Located<DescribeBlock>[];
};

/** Every test and describe under `nodes`, in source order. */
function locate(nodes: readonly TestNode[], ancestors: readonly DescribeBlock[]): LocatedNodes {
  const tests: Located<TestCase>[] = [];
  const describes: Located<DescribeBlock>[] = [];
  for (const node of nodes) {
    if (node.type === "test") {
      tests.push({ node, ancestors });
      continue;
    }
    describes.push({ node, ancestors });
    const inner = locate(node.children, [...ancestors, node]);
    tests.push(...inner.tests);
    describes.push(...inner.describes);
  }
  return { tests, describes };
}

const asAdded = <T>(head: Located<T>): AddedItem<T> => ({ state: "added", head });

function matchTests(
  base: readonly Located<TestCase>[],
  head: readonly Located<TestCase>[],
): readonly TestMatch[] {
  // The body pass sees only what the key pass left over: it finds renamed tests.
  const { slots, unpairedHead } = pairInPasses(base, head, [hasSameKey, hasSameBody]);
  return [
    ...slots.map(
      (slot): TestMatch =>
        slot.head === undefined
          ? { state: "removed", base: slot.base }
          : {
              state: "paired",
              base: slot.base,
              head: slot.head,
              expectPairs: pairBodies(slot.base.node.body, slot.head.node.body),
            },
    ),
    ...unpairedHead.map(asAdded),
  ];
}

function matchDescribes(
  base: readonly Located<DescribeBlock>[],
  head: readonly Located<DescribeBlock>[],
): readonly DescribeMatch[] {
  const { slots, unpairedHead } = pairInPasses(base, head, [hasSameKey]);
  return [
    ...slots.flatMap((slot): readonly DescribeMatch[] =>
      slot.head === undefined ? [] : [{ state: "paired", base: slot.base, head: slot.head }],
    ),
    ...unpairedHead.map(asAdded),
  ];
}

const keyOf = (located: Located<TestNode>): readonly string[] => [
  ...located.ancestors.map((ancestor) => ancestor.title),
  located.node.title,
];

function hasSameKey(base: Located<TestNode>, head: Located<TestNode>): boolean {
  return sameList(keyOf(base), keyOf(head), (a, b) => a === b);
}

function hasSameBody(base: Located<TestCase>, head: Located<TestCase>): boolean {
  const baseBody = base.node.body;
  const headBody = head.node.body;
  return (
    baseBody.type === "present" &&
    headBody.type === "present" &&
    baseBody.fingerprint === headBody.fingerprint
  );
}

function pairBodies(base: TestBody, head: TestBody): readonly ExpectPair[] {
  return base.type === "present" && head.type === "present"
    ? pairExpects(base.expects, head.expects)
    : [];
}
