import type { Expression, ParseResult } from "@babel/parser";

export type CallExpression = Extract<Expression, { readonly type: "CallExpression" }>;
export type MemberExpression = Extract<Expression, { readonly type: "MemberExpression" }>;
export type Callee = CallExpression["callee"];
export type Argument = CallExpression["arguments"][number];

/** The part that every Babel node has. */
export type SyntaxNode = SourceRange & { readonly type: string };

type SourceRange = { readonly start?: number | null; readonly end?: number | null };

/** Returns the source text of a node without whitespace and comments. */
export type Normalize = (node: SourceRange) => string;

/** A token of the file being parsed, as its position in the source. */
type Token = { readonly start: number; readonly end: number };

/** The ways to read the text of a node from the file being parsed. */
export type SourceText = {
  readonly normalize: Normalize;
  /** Returns the source text of a node, unmodified. */
  readonly original: (node: SourceRange) => string;
  /** Returns the tokens of a node in source order, without comments. */
  readonly tokens: (node: SourceRange) => readonly Token[];
};

export function createSourceText(source: string, file: ParseResult): SourceText {
  const original: SourceText["original"] = ({ start, end }) =>
    source.slice(start ?? 0, end ?? source.length);
  const tokens = createTokenReader(source, file);
  return { normalize: (node) => tokens(node).map(original).join(""), original, tokens };
}

function createTokenReader(source: string, file: ParseResult): SourceText["tokens"] {
  // Babel lists comments among the tokens, and documents the token type as opaque.
  const commentStarts = new Set(file.comments?.map((comment) => comment.start));
  const allTokens: readonly Token[] = file.tokens ?? [];
  const tokens = allTokens.filter((token) => !commentStarts.has(token.start));
  // Looked up by start, because scanning every token for every test is quadratic.
  const indexByStart = new Map(tokens.map((token, index) => [token.start, index]));
  return ({ start, end }) => {
    const first = indexByStart.get(start ?? 0) ?? tokens.length;
    let afterLast = first;
    let token = tokens[afterLast];
    while (token !== undefined && token.end <= (end ?? source.length)) {
      afterLast += 1;
      token = tokens[afterLast];
    }
    return tokens.slice(first, afterLast);
  };
}

export function isCallExpression(node: SyntaxNode): node is CallExpression {
  return node.type === "CallExpression";
}

export function isMemberExpression(node: SyntaxNode): node is MemberExpression {
  return node.type === "MemberExpression";
}

/** The direct child nodes in source order. */
export function childNodes(node: SyntaxNode): readonly SyntaxNode[] {
  const values: readonly unknown[] = Object.values(node);
  return values
    .flat()
    .filter(isSyntaxNode)
    .toSorted((a, b) => (a.start ?? 0) - (b.start ?? 0));
}

export function lineOf(node: {
  readonly loc?: { readonly start: { readonly line: number } } | null;
}): number {
  return node.loc?.start.line ?? 1;
}

function isSyntaxNode(value: unknown): value is SyntaxNode {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}
