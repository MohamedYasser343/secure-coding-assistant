import ts from "typescript";
import { unwrap } from "../project/origin.ts";
import type { SinkContext } from "./types.ts";

/** The constant text an address is known to start with. */
function leadingText(node: ts.Expression, context: SinkContext, depth = 0): string {
  const value = unwrap(node);
  if (depth > 4) return "";
  if (ts.isStringLiteralLike(value)) return value.text;
  if (ts.isTemplateExpression(value)) {
    const [first] = value.templateSpans;
    return value.head.text || (first ? leadingText(first.expression, context, depth + 1) : "");
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return leadingText(value.left, context, depth + 1);
  if (ts.isIdentifier(value)) {
    const declaration = context.origins.declarationOf(value);
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
    )
      return leadingText(declaration.initializer, context, depth + 1);
  }
  return "";
}

/** True when input cannot choose where the address points: a fixed host, or a fixed local path. */
export function fixedDestination(context: SinkContext): boolean {
  return /^(?:https?:\/\/[^/?#\\]+[/?#]|\/[^/\\])/i.test(leadingText(context.value, context));
}
