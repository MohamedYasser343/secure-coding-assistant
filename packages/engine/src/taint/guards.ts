import ts from "typescript";
import { type Origins, unwrap } from "../project/origin.ts";
import type { RuleId } from "../types.ts";

export type GuardKind = "allowlist" | "regex" | "path-prefix" | "url-host" | "relative-url" | "proto-key";

/** `target` is safe for `rules` once the check is known to have held. */
export interface Clear {
  target: ts.Expression;
  rules: RuleId[] | "all";
}

export interface GuardEffect {
  whenTrue: Clear[];
  whenFalse: Clear[];
}

const NONE: GuardEffect = { whenTrue: [], whenFalse: [] };
const EQUALS = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken]);
const DIFFERS = new Set([ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

const isLiteral = (node: ts.Node) => ts.isStringLiteralLike(node) || ts.isNumericLiteral(node);

/** Anchored at both ends with no construct that lets arbitrary characters through. */
function isStrictPattern(literal: string): boolean {
  const end = literal.lastIndexOf("/");
  const source = literal.slice(1, end);
  if (literal.slice(end + 1).includes("m")) return false;
  if (!source.startsWith("^") || !source.endsWith("$") || source.endsWith("\\$")) return false;
  const unescaped = source.replace(/\\[^SWD]/g, "");
  return !/\\[SWD]|\[\^|[.|]/.test(unescaped);
}

export function createGuards(origins: Origins) {
  /** A list, set or map whose members are written out in the input. */
  function isConstantCollection(expression: ts.Expression): boolean {
    const value = origins.resolveValue(expression);
    if (value?.kind !== "node") return false;
    const node = value.node;
    if (ts.isObjectLiteralExpression(node)) return true;
    const list = ts.isNewExpression(node) ? node.arguments?.[0] : node;
    return (
      !!list &&
      ts.isArrayLiteralExpression(list) &&
      list.elements.length > 0 &&
      list.elements.every(isLiteral)
    );
  }

  const all = (target: ts.Expression): Clear => ({ target, rules: "all" });
  const whenTrue = (...clears: Clear[]): GuardEffect => ({ whenTrue: clears, whenFalse: [] });

  function fromCall(node: ts.CallExpression): GuardEffect {
    const callee = node.expression;
    if (!ts.isPropertyAccessExpression(callee)) return NONE;
    const [first, second] = node.arguments;
    const method = callee.name.text;
    if (!first) return NONE;
    if ((method === "includes" || method === "has") && isConstantCollection(callee.expression))
      return whenTrue(all(first));
    if (method === "hasOwn" && second && origins.originOf(callee) === "global:Object.hasOwn")
      return isConstantCollection(first) ? whenTrue(all(second)) : NONE;
    if (method === "test") {
      let pattern = unwrap(callee.expression);
      if (ts.isIdentifier(pattern)) {
        const declaration = origins.declarationOf(pattern);
        if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
          pattern = declaration.initializer;
      }
      if (ts.isRegularExpressionLiteral(pattern) && isStrictPattern(pattern.text))
        return whenTrue(all(first));
    }
    return NONE;
  }

  const textOf = (node: ts.Expression) => unwrap(node).getText().replace(/\?\./g, ".");

  /** Clears that hold whichever of the two sides was taken. */
  function both(a: Clear[], b: Clear[]): Clear[] {
    return a.flatMap((clear) => {
      const other = b.find((c) => textOf(c.target) === textOf(clear.target));
      if (!other) return [];
      if (clear.rules === "all") return [other];
      if (other.rules === "all") return [clear];
      const rules = clear.rules.filter((rule) => other.rules.includes(rule));
      return rules.length ? [{ target: clear.target, rules }] : [];
    });
  }

  return function guardEffect(condition: ts.Expression): GuardEffect {
    const node = unwrap(condition);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const inner = guardEffect(node.operand);
      return { whenTrue: inner.whenFalse, whenFalse: inner.whenTrue };
    }
    if (ts.isCallExpression(node)) return fromCall(node);
    if (!ts.isBinaryExpression(node)) return NONE;
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
      const left = guardEffect(node.left);
      const right = guardEffect(node.right);
      return {
        whenTrue: [...left.whenTrue, ...right.whenTrue],
        whenFalse: both(left.whenFalse, right.whenFalse),
      };
    }
    if (operator === ts.SyntaxKind.BarBarToken) {
      const left = guardEffect(node.left);
      const right = guardEffect(node.right);
      return {
        whenTrue: both(left.whenTrue, right.whenTrue),
        whenFalse: [...left.whenFalse, ...right.whenFalse],
      };
    }
    const literal = isLiteral(node.right) ? node.left : isLiteral(node.left) ? node.right : undefined;
    if (literal && EQUALS.has(operator)) return whenTrue(all(literal));
    if (literal && DIFFERS.has(operator)) return { whenTrue: [], whenFalse: [all(literal)] };
    return NONE;
  };
}
