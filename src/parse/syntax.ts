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

/** The two ways to read the text of a node from the file being parsed. */
export type SourceText = {
  readonly normalize: Normalize;
  /** Returns the source text of a node, unmodified. */
  readonly original: (node: SourceRange) => string;
};

export function createSourceText(source: string, file: ParseResult): SourceText {
  return {
    normalize: createNormalizer(source, file),
    original: ({ start, end }) => source.slice(start ?? 0, end ?? source.length),
  };
}

function createNormalizer(source: string, file: ParseResult): Normalize {
  // Babel lists comments among the tokens, and documents the token type as opaque.
  const commentStarts = new Set(file.comments?.map((comment) => comment.start));
  const allTokens: readonly { readonly start: number; readonly end: number }[] = file.tokens ?? [];
  const tokens = allTokens.filter((token) => !commentStarts.has(token.start));
  // Looked up by start, because scanning every token for every test is quadratic.
  const indexByStart = new Map(tokens.map((token, index) => [token.start, index]));
  return ({ start, end }) => {
    let text = "";
    let index = indexByStart.get(start ?? 0) ?? tokens.length;
    let token = tokens[index];
    while (token !== undefined && token.end <= (end ?? source.length)) {
      text += source.slice(token.start, token.end);
      index += 1;
      token = tokens[index];
    }
    return text;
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
