import ts from "typescript";
import { unwrap } from "../project/origin.ts";
import type { SinkContext } from "./types.ts";

/** An address as the constant text and other expressions it is put together from. */
function parts(node: ts.Expression, context: SinkContext, depth = 0): (string | ts.Expression)[] {
  const value = unwrap(node);
  if (depth > 6) return [value];
  if (ts.isStringLiteralLike(value)) return [value.text];
  if (ts.isTemplateExpression(value))
    return [
      value.head.text,
      ...value.templateSpans.flatMap((span) => [
        ...parts(span.expression, context, depth + 1),
        span.literal.text,
      ]),
    ];
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return [...parts(value.left, context, depth + 1), ...parts(value.right, context, depth + 1)];
  if (ts.isIdentifier(value)) {
    const declaration = context.origins.declarationOf(value);
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
    )
      return parts(declaration.initializer, context, depth + 1);
  }
  return [value];
}

/** True when input cannot choose where the address points: a fixed host, or a fixed local path. */
export function fixedDestination(context: SinkContext, bareSlash = false): boolean {
  const pieces = parts(context.value, context).filter((piece) => piece !== "");
  let text = "";
  let index = 0;
  while (typeof pieces[index] === "string") text += pieces[index++];
  if (/^(?:https?:\/\/[^/?#\\]+[/?#]|\/[^/\\])/i.test(text)) return true;

  // `${config.api}/users/...`: something that is not input, then a path
  const unknown = pieces[index];
  const next = pieces[index + 1];
  if (unknown === undefined || typeof unknown === "string" || context.isInput(unknown)) return false;
  if (typeof next !== "string") return false;
  // a lone "/" keeps a request on the base; a redirect with an empty base would get "//evil" from it
  if (text === "") return (bareSlash ? /^\/(?![/\\])/ : /^\/[^/\\]/).test(next);
  return /^https?:\/\/[^/?#]*$/i.test(text) && /^[/?#]/.test(next);
}
