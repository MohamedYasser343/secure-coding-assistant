import ts from "typescript";
import type { Origins } from "../project/origin.ts";
import { unwrap } from "../project/origin.ts";

const DANGEROUS_KEYS = ["__proto__", "constructor"];

/**
 * A recursive copy of one object's keys onto another with no check on the key names.
 * Returns the position of the parameter that is copied from.
 */
export function createMergeDetector(origins: Origins) {
  const known = new WeakMap<ts.SignatureDeclaration, number | undefined>();

  /** The object whose keys a loop walks: `for in o`, `Object.keys(o)`, `Object.entries(o)`. */
  function walkedObject(node: ts.Node): ts.Expression | undefined {
    if (ts.isForInStatement(node)) return node.expression;
    let keys: ts.Expression | undefined;
    if (ts.isForOfStatement(node)) keys = node.expression;
    else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "forEach"
    )
      keys = node.expression.expression;
    if (!keys) return undefined;
    const call = unwrap(keys);
    return ts.isCallExpression(call) &&
      /^global:Object\.(?:keys|entries)$/.test(origins.originOf(call.expression) ?? "")
      ? call.arguments[0]
      : undefined;
  }

  function analyse(fn: ts.SignatureDeclaration): number | undefined {
    const parameters = fn.parameters.map((parameter) => parameter.name.getText());
    let source: number | undefined;
    let writes = false;
    let recurses = false;
    const literals = new Set<string>();

    const collect = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node)) literals.add(node.text);
      ts.forEachChild(node, collect);
    };

    const visit = (node: ts.Node) => {
      const walked = walkedObject(node);
      if (walked) {
        const index = parameters.indexOf(unwrap(walked).getText());
        if (index >= 0) source = index;
      }
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isElementAccessExpression(node.left) &&
        !ts.isStringLiteralLike(node.left.argumentExpression) &&
        !ts.isNumericLiteral(node.left.argumentExpression)
      )
        writes = true;
      if (ts.isCallExpression(node)) {
        const callee = origins.resolveValue(node.expression);
        if (callee?.kind === "node" && callee.node === fn) recurses = true;
        // a denylist kept outside the function: BLOCKED.includes(key)
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          /^(?:includes|has)$/.test(node.expression.name.text)
        ) {
          const list = origins.resolveValue(node.expression.expression);
          if (list?.kind === "node") collect(list.node);
        }
      }
      if (ts.isStringLiteralLike(node)) literals.add(node.text);
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(fn, visit);

    const checked = DANGEROUS_KEYS.every((key) => literals.has(key));
    return writes && recurses && !checked ? source : undefined;
  }

  return function mergedParameter(fn: ts.SignatureDeclaration): number | undefined {
    if (!known.has(fn)) known.set(fn, analyse(fn));
    return known.get(fn);
  };
}
