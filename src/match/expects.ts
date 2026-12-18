import type { Expect, ExpectedArgument, Matcher } from "../parse/index.js";
import type { ExpectPair } from "./index.js";
import { pairInPasses, sameList } from "./pairing.js";

/** Identical expects pair first, then the rest of each group in source order. */
export function pairExpects(
  base: readonly Expect[],
  head: readonly Expect[],
): readonly ExpectPair[] {
  return pairInPasses(base, head, [isIdentical, isSameGroup]).slots.flatMap((slot) =>
    slot.head === undefined ? [] : [{ base: slot.base, head: slot.head }],
  );
}

function isSameGroup(base: Expect, head: Expect): boolean {
  return (
    base.argument === head.argument &&
    sameList(chainOf(base.matcher), chainOf(head.matcher), (a, b) => a === b)
  );
}

function isIdentical(base: Expect, head: Expect): boolean {
  return (
    isSameGroup(base, head) &&
    base.matcher.type === head.matcher.type &&
    sameList(expectedOf(base.matcher), expectedOf(head.matcher), isSameExpected)
  );
}

const chainOf = (matcher: Matcher): readonly string[] =>
  matcher.type === "absent" ? [] : matcher.chain;

const expectedOf = (matcher: Matcher): readonly ExpectedArgument[] =>
  matcher.type === "value" ? matcher.expected : [];

// A literal is compared by value, so `'a'` and `"a"` are the same expected argument.
function isSameExpected(a: ExpectedArgument, b: ExpectedArgument): boolean {
  return a.type === "literal"
    ? b.type === "literal" && a.canonical === b.canonical
    : b.type === "expression" && a.source === b.source;
}
