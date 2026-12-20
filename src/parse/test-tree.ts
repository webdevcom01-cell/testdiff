import type { ParseResult } from "@babel/parser";
import { readExpects } from "./expects.js";
import type { Modifier, TestBody, TestNode } from "./index.js";
import {
  type Argument,
  type CallExpression,
  type Callee,
  childNodes,
  createSourceText,
  isCallExpression,
  lineOf,
  type Normalize,
  type SourceText,
  type SyntaxNode,
} from "./syntax.js";

type BaseName = { readonly type: TestNode["type"]; readonly modifier?: Modifier["name"] };

const baseNames: ReadonlyMap<string, BaseName> = new Map<string, BaseName>([
  ["it", { type: "test" }],
  ["test", { type: "test" }],
  ["describe", { type: "describe" }],
  ["xit", { type: "test", modifier: "skip" }],
  ["xtest", { type: "test", modifier: "skip" }],
  ["xdescribe", { type: "describe", modifier: "skip" }],
  ["fit", { type: "test", modifier: "only" }],
  ["fdescribe", { type: "describe", modifier: "only" }],
]);

const chainProperties: ReadonlySet<string> = new Set([
  "skip",
  "only",
  "todo",
  "concurrent",
  "sequential",
  "fails",
  "failing",
  "shuffle",
]);

/** Properties that take an argument first and return the function that takes the title. */
const curriedProperties: ReadonlyMap<string, "table" | "condition"> = new Map([
  ["each", "table"],
  ["for", "table"],
  ["skipIf", "condition"],
  ["runIf", "condition"],
]);

/** What is called, for example `it.skip.each(table)` in `it.skip.each(table)(title, fn)`. */
type Chain = {
  readonly type: TestNode["type"];
  readonly modifiers: readonly Modifier[];
  /** What comes next: more properties or the title, the argument of a curried form, or the title. */
  readonly next: "property-or-title" | "table" | "condition" | "title";
};

export function buildTestTree(source: string, file: ParseResult): readonly TestNode[] {
  return findTestNodes(file.program, createSourceText(source, file));
}

/** The outermost tests and describes in `node`, in source order. */
function findTestNodes(node: SyntaxNode, text: SourceText): readonly TestNode[] {
  const testCall = isCallExpression(node) ? readTestCall(node) : undefined;
  if (testCall === undefined) {
    return childNodes(node).flatMap((child) => findTestNodes(child, text));
  }
  const { call, chain, title, options } = testCall;
  const callback = findCallback(options);
  const shared = {
    title: readTitle(title, text.normalize),
    line: lineOf(call),
    modifiers: [...chain.modifiers, ...options.flatMap(optionModifiers)],
  };
  const testNode: TestNode =
    chain.type === "test"
      ? { type: "test", ...shared, endLine: endLineOf(call), body: readBody(callback, text) }
      : {
          type: "describe",
          ...shared,
          children: callback === undefined ? [] : findTestNodes(callback, text),
        };
  // Anything outside the callback, such as an `each` table, belongs to the enclosing level.
  const outsideCallback = childNodes(call).filter((child) => child !== callback);
  return [testNode, ...outsideCallback.flatMap((child) => findTestNodes(child, text))];
}

type TestCall = {
  readonly call: CallExpression;
  readonly chain: Chain;
  readonly title: Argument;
  /** The arguments after the title: options, callback and timeout. */
  readonly options: readonly Argument[];
};

function readTestCall(call: CallExpression): TestCall | undefined {
  const chain = readChain(call.callee);
  const [title, ...options] = call.arguments;
  if (chain === undefined || awaitsArgument(chain) || title === undefined) {
    return undefined;
  }
  return { call, chain, title, options };
}

function readChain(callee: Callee): Chain | undefined {
  switch (callee.type) {
    case "Identifier": {
      const base = baseNames.get(callee.name);
      if (base === undefined) {
        return undefined;
      }
      const { type, modifier } = base;
      const modifiers = modifier ? [{ name: modifier, line: lineOf(callee) }] : [];
      return { type, modifiers, next: "property-or-title" };
    }
    case "MemberExpression": {
      const chain = readChain(callee.object);
      if (chain?.next !== "property-or-title" || callee.computed) {
        return undefined;
      }
      return callee.property.type === "Identifier"
        ? extendChain(chain, callee.property.name, lineOf(callee.property))
        : undefined;
    }
    case "CallExpression": {
      const chain = readChain(callee.callee);
      return chain !== undefined && awaitsArgument(chain) ? { ...chain, next: "title" } : undefined;
    }
    case "TaggedTemplateExpression": {
      const chain = readChain(callee.tag);
      return chain?.next === "table" ? { ...chain, next: "title" } : undefined;
    }
    default:
      return undefined;
  }
}

function extendChain(chain: Chain, name: string, line: number): Chain | undefined {
  const argument = curriedProperties.get(name);
  if (argument !== undefined) {
    return { ...chain, next: argument };
  }
  // Other properties, such as `extend` and `beforeEach`, do not define a test.
  if (!chainProperties.has(name)) {
    return undefined;
  }
  return isModifierName(name)
    ? { ...chain, modifiers: [...chain.modifiers, { name, line }] }
    : chain;
}

function awaitsArgument({ next }: Chain): boolean {
  return next === "table" || next === "condition";
}

function isModifierName(name: string): name is Modifier["name"] {
  return name === "skip" || name === "only" || name === "todo";
}

/** `{ skip: true }`, `{ only: true }` and `{ todo: true }` as modifiers, in source order. */
function optionModifiers(argument: Argument): readonly Modifier[] {
  if (argument.type !== "ObjectExpression") {
    return [];
  }
  return argument.properties.flatMap((property) => {
    if (
      property.type !== "ObjectProperty" ||
      property.computed ||
      property.value.type !== "BooleanLiteral" ||
      !property.value.value
    ) {
      return [];
    }
    const name = keyName(property.key);
    return name !== undefined && isModifierName(name) ? [{ name, line: lineOf(property) }] : [];
  });
}

type ObjectProperty = Extract<
  Extract<Argument, { readonly type: "ObjectExpression" }>["properties"][number],
  { readonly type: "ObjectProperty" }
>;

/** The name of a non-computed key written as an identifier or a string. */
function keyName(key: ObjectProperty["key"]): string | undefined {
  if (key.type === "Identifier") {
    return key.name;
  }
  return key.type === "StringLiteral" ? key.value : undefined;
}

function findCallback(options: readonly Argument[]): Argument | undefined {
  return (
    options.find(isFunction) ??
    options.find(({ type }) => type !== "ObjectExpression" && type !== "NumericLiteral")
  );
}

function isFunction(
  node: Argument,
): node is Extract<Argument, { type: "FunctionExpression" | "ArrowFunctionExpression" }> {
  return node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
}

function endLineOf(call: CallExpression): number {
  return call.loc?.end.line ?? lineOf(call);
}

function readTitle(title: Argument, normalize: Normalize): string {
  if (title.type === "StringLiteral") {
    return title.value;
  }
  if (title.type === "TemplateLiteral" && title.expressions.length === 0) {
    return title.quasis.map(({ value }) => value.cooked ?? value.raw).join("");
  }
  return normalize(title);
}

function readBody(callback: Argument | undefined, text: SourceText): TestBody {
  if (callback === undefined) {
    return { type: "absent" };
  }
  if (!isFunction(callback)) {
    return { type: "present", fingerprint: text.normalize(callback), expects: [] };
  }
  return {
    type: "present",
    fingerprint: text.normalize(callback.body),
    expects: readExpects(callback, text),
  };
}
