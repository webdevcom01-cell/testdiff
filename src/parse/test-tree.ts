import type { ParseResult } from "@babel/parser";
import type { Modifier, TestBody, TestNode } from "./index.js";
import {
  type Argument,
  type CallExpression,
  type Callee,
  childNodes,
  createNormalizer,
  isCallExpression,
  lineOf,
  type Normalize,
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

/** What is called, for example `it.skip.each(table)` in `it.skip.each(table)(title, fn)`. */
type Chain = {
  readonly type: TestNode["type"];
  readonly modifiers: readonly Modifier[];
  /** Absent after a curried call: `it.each(table)` takes the title next, `it.each` does not. */
  readonly lastProperty?: string;
};

export function buildTestTree(source: string, file: ParseResult): readonly TestNode[] {
  return findTestNodes(file.program, createNormalizer(source, file));
}

/** The outermost tests and describes in `node`, in source order. */
function findTestNodes(node: SyntaxNode, normalize: Normalize): readonly TestNode[] {
  const testCall = isCallExpression(node) ? readTestCall(node) : undefined;
  if (testCall === undefined) {
    return childNodes(node).flatMap((child) => findTestNodes(child, normalize));
  }
  const { call, chain, title, options } = testCall;
  const callback = findCallback(options);
  const shared = {
    title: readTitle(title, normalize),
    line: lineOf(call),
    modifiers: [...chain.modifiers, ...options.flatMap(skipOptions)],
  };
  const testNode: TestNode =
    chain.type === "test"
      ? { type: "test", ...shared, body: readBody(callback, normalize) }
      : {
          type: "describe",
          ...shared,
          children: callback === undefined ? [] : findTestNodes(callback, normalize),
        };
  // Anything outside the callback, such as an `each` table, belongs to the enclosing level.
  const outsideCallback = childNodes(call).filter((child) => child !== callback);
  return [testNode, ...outsideCallback.flatMap((child) => findTestNodes(child, normalize))];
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
  if (chain === undefined || isCurried(chain) || title === undefined) {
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
      return { type, modifiers: modifier ? [{ name: modifier, line: lineOf(callee) }] : [] };
    }
    case "MemberExpression": {
      const chain = readChain(callee.object);
      if (chain === undefined || callee.computed || callee.property.type !== "Identifier") {
        return undefined;
      }
      const { name } = callee.property;
      const modifiers = isModifierName(name)
        ? [...chain.modifiers, { name, line: lineOf(callee.property) }]
        : chain.modifiers;
      return { type: chain.type, modifiers, lastProperty: name };
    }
    case "CallExpression": {
      const chain = readChain(callee.callee);
      return chain !== undefined && isCurried(chain) ? afterCurriedCall(chain) : undefined;
    }
    case "TaggedTemplateExpression": {
      const chain = readChain(callee.tag);
      return chain?.lastProperty === "each" ? afterCurriedCall(chain) : undefined;
    }
    default:
      return undefined;
  }
}

function isCurried({ lastProperty }: Chain): boolean {
  return lastProperty === "each" || lastProperty === "skipIf" || lastProperty === "runIf";
}

function afterCurriedCall({ type, modifiers }: Chain): Chain {
  return { type, modifiers };
}

function isModifierName(name: string): name is Modifier["name"] {
  return name === "skip" || name === "only" || name === "todo";
}

/** `{ skip: true }` as a modifier. */
function skipOptions(argument: Argument): readonly Modifier[] {
  if (argument.type !== "ObjectExpression") {
    return [];
  }
  return argument.properties
    .filter(
      (property) =>
        property.type === "ObjectProperty" &&
        !property.computed &&
        ((property.key.type === "Identifier" && property.key.name === "skip") ||
          (property.key.type === "StringLiteral" && property.key.value === "skip")) &&
        property.value.type === "BooleanLiteral" &&
        property.value.value,
    )
    .map((property) => ({ name: "skip", line: lineOf(property) }));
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

function readTitle(title: Argument, normalize: Normalize): string {
  if (title.type === "StringLiteral") {
    return title.value;
  }
  if (title.type === "TemplateLiteral" && title.expressions.length === 0) {
    return title.quasis.map(({ value }) => value.cooked ?? value.raw).join("");
  }
  return normalize(title);
}

function readBody(callback: Argument | undefined, normalize: Normalize): TestBody {
  if (callback === undefined) {
    return { type: "absent" };
  }
  const fingerprint = normalize(isFunction(callback) ? callback.body : callback);
  return { type: "present", fingerprint, expects: [] };
}
