import type { NonEmpty } from "../shared/types.js";
import type { Expect, Matcher } from "./index.js";
import { readExpectedArgument } from "./literal.js";
import {
  type Argument,
  type CallExpression,
  type Callee,
  childNodes,
  isCallExpression,
  isMemberExpression,
  lineOf,
  type SourceText,
  type SyntaxNode,
} from "./syntax.js";

const snapshotMatchers: ReadonlySet<string> = new Set([
  "toMatchSnapshot",
  "toMatchInlineSnapshot",
  "toThrowErrorMatchingSnapshot",
  "toThrowErrorMatchingInlineSnapshot",
  "toMatchFileSnapshot",
]);

/** A node together with the nodes around it, innermost first. */
type Enclosed = { readonly node: SyntaxNode; readonly parent: Enclosed | undefined };

/** Every expect call written inside `callback`, at any depth, in source order. */
export function readExpects(callback: SyntaxNode, text: SourceText): readonly Expect[] {
  return findExpects({ node: callback, parent: undefined }, text);
}

function findExpects(enclosed: Enclosed, text: SourceText): readonly Expect[] {
  const { node, parent } = enclosed;
  // A recognised expect is walked too: its arguments can hold more expects.
  const inside = childNodes(node).flatMap((child) =>
    findExpects({ node: child, parent: enclosed }, text),
  );
  if (!isCallExpression(node) || !isExpectCallee(node.callee)) {
    return inside;
  }
  const expect: Expect = {
    argument: readArgument(node, text),
    line: lineOf(node),
    matcher: readMatcher(node, parent, text),
  };
  return [expect, ...inside];
}

/** `expect` or `expect.soft`. */
function isExpectCallee(callee: Callee): boolean {
  if (callee.type === "Identifier") {
    return callee.name === "expect";
  }
  return (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "expect" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "soft"
  );
}

/** The text between the parentheses of the expect call, without a trailing comma. */
function readArgument(expectCall: CallExpression, text: SourceText): string {
  const { callee, typeArguments } = expectCall;
  // The callee and the type arguments can hold parentheses too: `(expect)<() => void>(x)`.
  const afterCallee = typeArguments?.end ?? callee.end ?? 0;
  const tokens = text.tokens(expectCall).map((token) => ({
    start: token.start,
    text: text.original(token),
  }));
  const opening = tokens.findIndex((token) => token.start >= afterCallee && token.text === "(");
  const inside = tokens.slice(opening + 1, -1).map((token) => token.text);
  return (inside.at(-1) === "," ? inside.slice(0, -1) : inside).join("");
}

/** Reads the member accesses that follow the expect call, up to the call that ends them. */
function readMatcher(
  expectCall: CallExpression,
  parent: Enclosed | undefined,
  text: SourceText,
): Matcher {
  const names: string[] = [];
  let current: SyntaxNode = expectCall;
  let enclosing = parent;
  while (enclosing !== undefined) {
    const { node } = enclosing;
    if (isCallExpression(node) && node.callee === current) {
      return toMatcher(names, node.arguments, text);
    }
    const isNextProperty = isMemberExpression(node) && node.object === current && !node.computed;
    if (!isNextProperty || node.property.type !== "Identifier") {
      break;
    }
    names.push(node.property.name);
    current = node;
    enclosing = enclosing.parent;
  }
  return { type: "absent" };
}

function toMatcher(
  names: readonly string[],
  matcherArguments: readonly Argument[],
  text: SourceText,
): Matcher {
  const [first, ...rest] = names;
  if (first === undefined) {
    return { type: "absent" };
  }
  const chain: NonEmpty<string> = [first, ...rest];
  if (snapshotMatchers.has(rest.at(-1) ?? first)) {
    return { type: "snapshot", chain };
  }
  const expected = matcherArguments.map((argument) => readExpectedArgument(argument, text));
  return { type: "value", chain, expected };
}
