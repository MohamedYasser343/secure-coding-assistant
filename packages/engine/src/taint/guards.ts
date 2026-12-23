import ts from "typescript";
import { type Origins, unwrap } from "../project/origin.ts";
import type { RuleId } from "../types.ts";

export type GuardKind = "allowlist" | "regex" | "path-prefix" | "url-host" | "relative-url" | "proto-key";

export type Fact = "leading-slash" | "not-double-slash" | "not-proto" | "not-constructor";

/** Pairs of facts that together make a value safe for a rule, however far apart the checks are. */
export const PROVEN_BY: [Fact, Fact, RuleId][] = [
  ["leading-slash", "not-double-slash", "open-redirect"],
  ["not-proto", "not-constructor", "prototype-pollution"],
];

/** `target` is safe for `rules` once the check is known to have held. */
export interface Clear {
  target: ts.Expression;
  rules: RuleId[] | "all";
  /** Half of a two-part check; it proves nothing until both halves hold. */
  fact?: Fact;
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

export function createGuards(origins: Origins, helper: (call: ts.CallExpression) => GuardEffect) {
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

  const URL_RULES: RuleId[] = ["open-redirect", "ssrf"];

  /** `new URL(x).hostname`, or `url.host` where `url = new URL(x)`: what an allowlist on it vouches for. */
  function urlHostTargets(expression: ts.Expression): ts.Expression[] {
    const node = unwrap(expression);
    if (!ts.isPropertyAccessExpression(node) || !/^(?:hostname|host|origin)$/.test(node.name.text)) return [];
    let url = unwrap(node.expression);
    const targets: ts.Expression[] = [];
    if (ts.isIdentifier(url)) {
      const declaration = origins.declarationOf(url);
      if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return [];
      targets.push(url);
      url = unwrap(declaration.initializer);
    }
    if (!ts.isNewExpression(url) || origins.originOf(url.expression) !== "global:URL") return [];
    const [address] = url.arguments ?? [];
    return address ? [...targets, address] : [];
  }

  const hostChecked = (expression: ts.Expression): Clear[] =>
    urlHostTargets(expression).map((target) => ({ target, rules: URL_RULES }));

  /** The declared value behind a name, or the expression itself. */
  function meaning(expression: ts.Expression): ts.Expression {
    const node = unwrap(expression);
    if (!ts.isIdentifier(node)) return node;
    const declaration = origins.declarationOf(node);
    return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer
      ? unwrap(declaration.initializer)
      : node;
  }

  const calledAs = (node: ts.Expression, pattern: RegExp) =>
    ts.isCallExpression(node) && pattern.test(origins.originOf(node.expression) ?? "");

  /** `..` segments are already folded away. */
  const isNormalised = (expression: ts.Expression) =>
    calledAs(meaning(expression), /^(?:path:(?:resolve|join|normalize)|fs:realpathSync)$/);

  function endsWithSeparator(expression: ts.Expression, depth = 0): boolean {
    const node = unwrap(expression);
    if (depth > 4) return false;
    if (origins.originOf(node) === "path:sep") return true;
    if (ts.isStringLiteralLike(node)) return node.text.endsWith("/");
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return endsWithSeparator(node.right, depth + 1);
    if (ts.isTemplateExpression(node)) {
      const last = node.templateSpans.at(-1)!;
      return last.literal.text
        ? last.literal.text.endsWith("/")
        : endsWithSeparator(last.expression, depth + 1);
    }
    const declared = meaning(node);
    return declared !== node && endsWithSeparator(declared, depth + 1);
  }

  /** `path.relative(root, p)`, possibly held in a variable: returns `p`. */
  function relativeTarget(expression: ts.Expression): ts.Expression | undefined {
    const node = meaning(expression);
    if (!ts.isCallExpression(node) || !calledAs(node, /^path:relative$/)) return undefined;
    const target = node.arguments[1];
    return target && isNormalised(target) ? target : undefined;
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
      return {
        whenTrue: [all(first), ...hostChecked(first)],
        whenFalse: deniedKeys(callee.expression, first),
      };
    if (method === "startsWith") {
      const climbs = ts.isStringLiteralLike(first) && first.text.startsWith("..");
      const inside = climbs ? relativeTarget(callee.expression) : undefined;
      if (inside) return { whenTrue: [], whenFalse: [{ target: inside, rules: ["path-traversal"] }] };
      if (isNormalised(callee.expression) && endsWithSeparator(first))
        return whenTrue({ target: callee.expression, rules: ["path-traversal"] });
    }
    if (method === "startsWith" && ts.isStringLiteralLike(first)) {
      const target = callee.expression;
      if (first.text === "/") return whenTrue({ target, rules: [], fact: "leading-slash" });
      if (first.text === "//")
        return { whenTrue: [], whenFalse: [{ target, rules: [], fact: "not-double-slash" }] };
    }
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
      const other = b.find((c) => textOf(c.target) === textOf(clear.target) && c.fact === clear.fact);
      if (!other) return [];
      if (clear.rules === "all") return [other];
      if (other.rules === "all") return [clear];
      const rules = clear.rules.filter((rule) => other.rules.includes(rule));
      return rules.length ? [{ target: clear.target, rules }] : [];
    });
  }

  // A Map, because `{ __proto__: ... }` in an object literal sets the prototype instead of a key.
  const KEY_FACTS = new Map<string, Fact>([
    ["__proto__", "not-proto"],
    ["constructor", "not-constructor"],
  ]);
  const keyFact = (target: ts.Expression, text: string): Clear[] => {
    const fact = KEY_FACTS.get(text);
    return fact ? [{ target, rules: [], fact }] : [];
  };

  /** A list of forbidden keys proves its facts when the value is not in it. */
  function deniedKeys(collection: ts.Expression, target: ts.Expression): Clear[] {
    const value = origins.resolveValue(collection);
    if (value?.kind !== "node") return [];
    const list = ts.isNewExpression(value.node) ? value.node.arguments?.[0] : value.node;
    if (!list || !ts.isArrayLiteralExpression(list as ts.Node)) return [];
    return (list as ts.ArrayLiteralExpression).elements.flatMap((element) =>
      ts.isStringLiteralLike(element) ? keyFact(target, element.text) : [],
    );
  }

  return function guardEffect(condition: ts.Expression): GuardEffect {
    const node = unwrap(condition);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      const inner = guardEffect(node.operand);
      return { whenTrue: inner.whenFalse, whenFalse: inner.whenTrue };
    }
    if (ts.isCallExpression(node)) {
      const builtIn = fromCall(node);
      return builtIn === NONE ? helper(node) : builtIn;
    }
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
    if (!literal || !(EQUALS.has(operator) || DIFFERS.has(operator))) return NONE;
    const written = (literal === node.left ? node.right : node.left) as ts.LiteralExpression;
    // being equal to "__proto__" is the dangerous case, not a proof of safety
    const same = KEY_FACTS.has(written.text) ? [] : [all(literal), ...hostChecked(literal)];
    const other = keyFact(literal, written.text);
    return EQUALS.has(operator) ? { whenTrue: same, whenFalse: other } : { whenTrue: other, whenFalse: same };
  };
}
