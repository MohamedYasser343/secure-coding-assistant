import ts from "typescript";
import { type Origins, unwrap } from "../project/origin.ts";
import type { RuleId } from "../types.ts";

export type GuardKind = "allowlist" | "regex" | "path-prefix" | "url-host" | "relative-url" | "proto-key";

export type Fact = "leading-slash" | "not-double-slash" | "not-backslash" | "not-proto" | "not-constructor";

/** Facts that together make a value safe for a rule, however far apart the checks are. */
export const PROVEN_BY: [Fact[], RuleId][] = [
  // browsers read "/\\host" like "//host"
  [["leading-slash", "not-double-slash", "not-backslash"], "open-redirect"],
  [["not-proto", "not-constructor"], "prototype-pollution"],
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

/** What an escape other than a plain punctuation mark stands for. */
const ESCAPES: Record<string, string> = {
  d: "",
  b: "",
  B: "",
  w: "_",
  s: " \n\r\t",
  n: "\n",
  r: "\r",
  t: "\t",
  f: "\f",
  v: "\v",
};

/**
 * The characters other than letters and digits that a strict pattern lets through. Nothing when the
 * pattern uses something this does not read (`\x27`, `\p{..}`, an escaped range end), since a character
 * it admits could then go unnoticed.
 */
function punctuation(source: string): Set<string> | undefined {
  const admitted = new Set<string>();
  const add = (char: string) => {
    if (!/[A-Za-z0-9]/.test(char)) admitted.add(char);
  };
  const startsRange = (at: number) => source[at] === "-" && source[at + 1] !== "]";
  let inClass = false;
  for (let i = 1; i < source.length - 1; i++) {
    const char = source[i]!;
    if (char === "\\") {
      const next = source[++i]!;
      const meant = ESCAPES[next];
      if (meant !== undefined) for (const one of meant) add(one);
      else if (/[A-Za-z0-9]/.test(next)) return undefined;
      else add(next);
      if (inClass && startsRange(i + 1)) return undefined;
    } else if (inClass) {
      if (char === "]") inClass = false;
      else if (startsRange(i + 1)) {
        if (source[i + 2] === "\\") return undefined;
        for (let code = char.charCodeAt(0); code <= source.charCodeAt(i + 2); code++)
          add(String.fromCharCode(code));
        i += 2;
      } else add(char);
    } else if (char === "[") inClass = true;
    else if (char === "{") {
      i = source.indexOf("}", i);
      if (i < 0) return undefined;
    } else if (char === "(" && source[i + 1] === "?") i += 2;
    else if (!"()*+?^$]}".includes(char)) add(char);
  }
  return admitted;
}

/** The characters an attack needs, for each rule. A pattern admitting none of them protects that rule. */
const NEEDS: [RuleId, string][] = [
  ["sql-injection", "'\"`\\ ;"],
  ["command-injection", " \n;|&$`()<>\"'\\"],
  ["code-injection", "().;'\"`[]= "],
  ["xss", "<>\"' "],
  ["path-traversal", "/\\"],
  ["ssrf", "/.:"],
  ["open-redirect", "/.:"],
  ["insecure-deserialization", "{(["],
];

/** The rules a strict pattern protects against, or nothing if it is not strict. */
function protectedBy(literal: string): RuleId[] {
  if (!isStrictPattern(literal)) return [];
  const end = literal.lastIndexOf("/");
  const source = literal.slice(1, end);
  const admitted = punctuation(source);
  if (!admitted) return [];
  const rules = NEEDS.filter(([, needed]) => ![...needed].some((char) => admitted.has(char))).map(
    ([rule]) => rule,
  );
  // a host written out in the pattern cannot be chosen by the input
  if (/^\^https\??:\\\/\\\/(?:[\w-]|\\\.)+\\\//.test(source)) rules.push("ssrf", "open-redirect");
  try {
    // two short probes, so even a hostile pattern finishes
    const pattern = new RegExp(source, literal.slice(end + 1).replace(/[gy]/g, ""));
    if (!pattern.test("__proto__") && !pattern.test("constructor")) rules.push("prototype-pollution");
  } catch {}
  return rules;
}

export function createGuards(origins: Origins, helper: (call: ts.CallExpression) => GuardEffect) {
  const mutations = new WeakMap<ts.SourceFile, { target: ts.Expression; added: ts.Expression[] }[]>();

  /** Every place in a file that may put something into a collection. */
  function mutationsIn(file: ts.SourceFile) {
    let found = mutations.get(file);
    if (found) return found;
    const list: { target: ts.Expression; added: ts.Expression[] }[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        const args = [...node.arguments];
        const added = /^(?:push|unshift|add)$/.test(method)
          ? args
          : method === "set"
            ? args.slice(0, 1)
            : method === "splice"
              ? args.slice(2)
              : undefined;
        if (added) list.push({ target: node.expression.expression, added });
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        // for `list[i] = x` the new member is x; for `map[key] = x` it is the key
        if (ts.isElementAccessExpression(node.left))
          list.push({ target: node.left.expression, added: [node.left.argumentExpression, node.right] });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    found = list;
    mutations.set(file, found);
    return found;
  }

  const writes = new WeakMap<ts.SourceFile, Set<ts.Declaration>>();

  /** The variables of a file that are given a value again after their declaration. */
  function writtenIn(file: ts.SourceFile): Set<ts.Declaration> {
    let found = writes.get(file);
    if (found) return found;
    const written = new Set<ts.Declaration>();
    const mark = (name: ts.Identifier) => {
      const declaration = origins.declarationOf(name);
      if (declaration) written.add(declaration);
    };
    /** `x`, `[x, y]`, `{ a: x, y = 1, ...z }`: every name the target writes. */
    const target = (expression: ts.Expression): void => {
      const node = unwrap(expression);
      if (ts.isIdentifier(node)) mark(node);
      else if (ts.isArrayLiteralExpression(node)) node.elements.forEach(target);
      else if (ts.isSpreadElement(node)) target(node.expression);
      else if (ts.isBinaryExpression(node)) target(node.left);
      else if (ts.isObjectLiteralExpression(node))
        for (const property of node.properties) {
          if (ts.isShorthandPropertyAssignment(property)) mark(property.name);
          else if (ts.isPropertyAssignment(property)) target(property.initializer);
          else if (ts.isSpreadAssignment(property)) target(property.expression);
        }
    };
    const visit = (node: ts.Node) => {
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      )
        target(node.left);
      else if (
        (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
      )
        target(node.operand);
      else if (
        (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
        !ts.isVariableDeclarationList(node.initializer)
      )
        target(node.initializer);
      // `var x = 1; var x = y` declares one variable and writes it twice
      else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const first = origins.declarationOf(node.name);
        if (first && first !== node && node.initializer) written.add(first);
      }
      ts.forEachChild(node, visit);
    };
    // a file too deeply nested to walk is reported by the analysis itself
    visit(file);
    found = written;
    writes.set(file, found);
    return found;
  }

  /** Whether the initializer of a variable still says what it holds wherever it is read. */
  const keepsValue = (declaration: ts.VariableDeclaration) =>
    !!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) ||
    !writtenIn(declaration.getSourceFile()).has(declaration);

  /** No variable on the way to what `expression` names is ever written again. */
  function neverRewritten(expression: ts.Expression, depth = 0): boolean {
    const node = unwrap(expression);
    if (!ts.isIdentifier(node) || depth > 8) return true;
    const declaration = origins.declarationOf(node);
    if (!declaration || !ts.isVariableDeclaration(declaration)) return true;
    if (!keepsValue(declaration)) return false;
    return !declaration.initializer || neverRewritten(declaration.initializer, depth + 1);
  }

  /** The written-out value behind `expression`, unless a variable holding it can change. */
  function trustedNode(expression: ts.Expression): ts.Node | undefined {
    const node = nodeOf(expression);
    if (!node || !neverRewritten(expression)) return undefined;
    // the declaration may be in another file than the name that led here
    const owner = node.parent;
    return owner && ts.isVariableDeclaration(owner) && !keepsValue(owner) ? undefined : node;
  }

  const nodeOf = (expression: ts.Expression) => {
    const value = origins.resolveValue(expression);
    return value?.kind === "node" ? value.node : undefined;
  };

  /** Whether something not written out in the source is ever added to `collection`. */
  function takesInput(collection: ts.Node, usedIn: ts.SourceFile): boolean {
    const isMap = ts.isObjectLiteralExpression(collection);
    return [...new Set([collection.getSourceFile(), usedIn])].some((file) =>
      mutationsIn(file).some(({ target, added }) => {
        // only the key of an object, set or map decides who is a member
        const members = isMap ? added.slice(0, 1) : added;
        return members.some((member) => !isLiteral(member)) && nodeOf(target) === collection;
      }),
    );
  }

  /** A list, set or map whose members are written out in the input. */
  function isConstantCollection(expression: ts.Expression): boolean {
    const written = unwrap(expression);
    if (
      ts.isCallExpression(written) &&
      /^global:Object\.(?:keys|values)$/.test(origins.originOf(written.expression) ?? "")
    ) {
      const [object] = written.arguments;
      return !!object && isConstantCollection(object);
    }
    const node = trustedNode(expression);
    if (!node) return false;
    if (takesInput(node, expression.getSourceFile())) return false;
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
      if (!keepsValue(declaration)) return [];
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
    return declaration &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer &&
      keepsValue(declaration)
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

  /** The text of a string that is written out in full, `path.sep` included. */
  function writtenText(expression: ts.Expression, depth = 0): string | undefined {
    const node = meaning(expression);
    if (depth > 4) return undefined;
    if (origins.originOf(node) === "path:sep") return "/";
    if (ts.isStringLiteralLike(node)) return node.text;
    const join = (parts: (string | undefined)[]) => (parts.includes(undefined) ? undefined : parts.join(""));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return join([writtenText(node.left, depth + 1), writtenText(node.right, depth + 1)]);
    if (ts.isTemplateExpression(node))
      return join([
        node.head.text,
        ...node.templateSpans.flatMap((s) => [writtenText(s.expression, depth + 1), s.literal.text]),
      ]);
    return undefined;
  }

  /** `/`, `C:\\`: every absolute path starts with it, so it keeps nothing inside. */
  const isRoot = (prefix: ts.Expression) => /^(?:[A-Za-z]:)?[\\/]*$/.test(writtenText(prefix) ?? "-");

  /** `path.relative(root, p)`, possibly held in a variable: returns `p`. */
  function relativeTarget(expression: ts.Expression): ts.Expression | undefined {
    const node = meaning(expression);
    if (!ts.isCallExpression(node) || !calledAs(node, /^path:relative$/)) return undefined;
    const target = node.arguments[1];
    return target && isNormalised(target) ? target : undefined;
  }

  const all = (target: ts.Expression): Clear => ({ target, rules: "all" });
  const whenTrue = (...clears: Clear[]): GuardEffect => ({ whenTrue: clears, whenFalse: [] });

  /** The source of a regular expression, written in place or held in a variable. */
  function patternText(expression: ts.Expression): string {
    const pattern = meaning(expression);
    return ts.isRegularExpressionLiteral(pattern) ? pattern.text : "";
  }

  /** `LIST.indexOf(x) === -1` and its relatives. */
  function fromPosition(node: ts.BinaryExpression): GuardEffect | undefined {
    const call = unwrap(node.left);
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
    const [value] = call.arguments;
    if (call.expression.name.text !== "indexOf" || !value) return undefined;
    if (!isConstantCollection(call.expression.expression)) return undefined;
    const operator = node.operatorToken.kind;
    const against = node.right.getText();
    const missing =
      (against === "-1" && EQUALS.has(operator)) ||
      (against === "0" && operator === ts.SyntaxKind.LessThanToken);
    const present =
      (against === "-1" && (DIFFERS.has(operator) || operator === ts.SyntaxKind.GreaterThanToken)) ||
      (against === "0" && operator === ts.SyntaxKind.GreaterThanEqualsToken);
    if (!missing && !present) return undefined;
    return missing ? { whenTrue: [], whenFalse: [all(value)] } : whenTrue(all(value));
  }

  /** A string or number written out, or a constant holding one. */
  const isFixed = (expression: ts.Expression) => isLiteral(meaning(expression));

  function fromCall(node: ts.CallExpression): GuardEffect {
    const callee = node.expression;
    const [first, second] = node.arguments;
    if (!first) return NONE;
    const origin = origins.originOf(callee) ?? "";
    if (origin === "global:isNaN") return { whenTrue: [], whenFalse: [all(first)] };
    if (/^global:Number\.(?:isInteger|isSafeInteger|isFinite)$/.test(origin)) return whenTrue(all(first));
    if (!ts.isPropertyAccessExpression(callee)) return NONE;
    const method = callee.name.text;
    if (method === "includes" && ts.isStringLiteralLike(first) && first.text === "\\")
      return { whenTrue: [], whenFalse: [{ target: callee.expression, rules: [], fact: "not-backslash" }] };
    if (method === "match") {
      const rules = protectedBy(patternText(first));
      return rules.length ? whenTrue({ target: callee.expression, rules }) : NONE;
    }
    if ((method === "includes" || method === "has") && isConstantCollection(callee.expression))
      return {
        whenTrue: [all(first), ...hostChecked(first)],
        whenFalse: deniedKeys(callee.expression, first),
      };
    if (method === "startsWith") {
      const climbs = ts.isStringLiteralLike(first) && first.text.startsWith("..");
      const inside = climbs ? relativeTarget(callee.expression) : undefined;
      if (inside) return { whenTrue: [], whenFalse: [{ target: inside, rules: ["path-traversal"] }] };
      if (isNormalised(callee.expression) && endsWithSeparator(first) && !isRoot(first))
        return whenTrue({ target: callee.expression, rules: ["path-traversal"] });
    }
    if (method === "startsWith" && ts.isStringLiteralLike(first)) {
      const target = callee.expression;
      if (first.text === "/") return whenTrue({ target, rules: [], fact: "leading-slash" });
      if (first.text === "//")
        return { whenTrue: [], whenFalse: [{ target, rules: [], fact: "not-double-slash" }] };
      if (first.text === "/\\")
        return { whenTrue: [], whenFalse: [{ target, rules: [], fact: "not-backslash" }] };
    }
    if (method === "hasOwn" && second && origins.originOf(callee) === "global:Object.hasOwn")
      return isConstantCollection(first) ? whenTrue(all(second)) : NONE;
    if (method === "test") {
      const rules = protectedBy(patternText(callee.expression));
      if (rules.length) return whenTrue({ target: first, rules });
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
    const node = trustedNode(collection);
    if (!node) return [];
    const list = ts.isNewExpression(node) ? node.arguments?.[0] : node;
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
    const position = fromPosition(node);
    if (position) return position;
    if (!(EQUALS.has(operator) || DIFFERS.has(operator))) return NONE;
    if (ts.isTypeOfExpression(node.left) && ts.isStringLiteralLike(node.right)) {
      // only these two types cannot carry an attack
      if (!/^(?:number|boolean)$/.test(node.right.text)) return NONE;
      const checked = [all(node.left.expression)];
      return EQUALS.has(operator) ? whenTrue(...checked) : { whenTrue: [], whenFalse: checked };
    }
    const literal = isFixed(node.right) ? node.left : isFixed(node.left) ? node.right : undefined;
    if (!literal) return NONE;
    const written = meaning(literal === node.left ? node.right : node.left) as ts.LiteralExpression;
    // being equal to "__proto__" is the dangerous case, not a proof of safety
    const same = KEY_FACTS.has(written.text) ? [] : [all(literal), ...hostChecked(literal)];
    const other = keyFact(literal, written.text);
    return EQUALS.has(operator) ? { whenTrue: same, whenFalse: other } : { whenTrue: other, whenFalse: same };
  };
}
