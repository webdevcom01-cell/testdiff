import type { Expression } from "@babel/parser";
import type { ExpectedArgument } from "./index.js";
import type { Argument, SourceText } from "./syntax.js";

type ObjectExpression = Extract<Expression, { readonly type: "ObjectExpression" }>;
type ArrayExpression = Extract<Expression, { readonly type: "ArrayExpression" }>;
type Property = ObjectExpression["properties"][number];
type ObjectProperty = Extract<Property, { readonly type: "ObjectProperty" }>;

/** Anything that can stand where a literal can: a matcher argument, an array element, a property value. */
type Candidate = Argument | ArrayExpression["elements"][number] | ObjectProperty["value"];

export function readExpectedArgument(argument: Argument, text: SourceText): ExpectedArgument {
  const source = text.original(argument);
  const canonical = canonicalOf(argument);
  return canonical === undefined
    ? { type: "expression", source }
    : { type: "literal", canonical, source };
}

/**
 * The canonical form of a literal, or `undefined` when `node` is not one.
 * Strings are the only quoted values, so a string never equals another kind of value.
 */
function canonicalOf(node: Candidate): string | undefined {
  switch (node?.type) {
    case "StringLiteral":
      return JSON.stringify(node.value);
    case "TemplateLiteral": {
      const cooked = node.expressions.length === 0 ? node.quasis[0]?.value.cooked : undefined;
      return typeof cooked === "string" ? JSON.stringify(cooked) : undefined;
    }
    case "NumericLiteral":
      return canonicalNumber(node.value);
    case "UnaryExpression":
      return node.operator === "-" && node.argument.type === "NumericLiteral"
        ? canonicalNumber(-node.argument.value)
        : undefined;
    case "BooleanLiteral":
      return String(node.value);
    case "NullLiteral":
      return "null";
    case "Identifier":
      return node.name === "undefined" ? "undefined" : undefined;
    case "ArrayExpression":
      return canonicalArray(node.elements);
    case "ObjectExpression":
      return canonicalObject(node.properties);
    default:
      return undefined;
  }
}

function canonicalNumber(value: number): string {
  // String(-0) is "0", but `toBe(0)` and `toBe(-0)` are different assertions.
  return Object.is(value, -0) ? "-0" : String(value);
}

function canonicalArray(elements: ArrayExpression["elements"]): string | undefined {
  const items = elements.map(canonicalOf);
  return items.includes(undefined) ? undefined : `[${items.join(",")}]`;
}

function canonicalObject(properties: readonly Property[]): string | undefined {
  // A map, so that a repeated key keeps only its last value, as in JavaScript.
  const valueByKey = new Map<string, string>();
  for (const property of properties) {
    const entry = property.type === "ObjectProperty" ? readEntry(property) : undefined;
    if (entry === undefined) {
      return undefined;
    }
    valueByKey.set(entry.key, entry.value);
  }
  const entries = [...valueByKey].map(([key, value]) => `${JSON.stringify(key)}:${value}`);
  // The keys are distinct, so sorting the entries sorts by key.
  return `{${entries.toSorted().join(",")}}`;
}

function readEntry(
  property: ObjectProperty,
): { readonly key: string; readonly value: string } | undefined {
  const key = property.shorthand ? undefined : keyOf(property);
  const value = canonicalOf(property.value);
  return key === undefined || value === undefined ? undefined : { key, value };
}

/** The key as JavaScript converts it: `1`, `"1"` and `0x1` are the same key. */
function keyOf(property: ObjectProperty): string | undefined {
  if (property.computed) {
    return undefined;
  }
  const { key } = property;
  const name = key.type === "Identifier" ? key.name : keyValue(key);
  // `__proto__: value` sets the prototype instead of adding a key, so it is not a plain literal.
  return name === "__proto__" ? undefined : name;
}

function keyValue(key: Exclude<ObjectProperty["key"], { type: "Identifier" }>): string | undefined {
  switch (key.type) {
    case "StringLiteral":
      return key.value;
    case "NumericLiteral":
      return String(key.value);
    default:
      return undefined;
  }
}
