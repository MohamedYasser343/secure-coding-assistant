import ts from "typescript";
import type { Project } from "./virtual.ts";

/** What an expression evaluates to, as far as it can be told without running the code. */
export type Value =
  | { kind: "external"; module: string; chain: string[] }
  | { kind: "module"; file: ts.SourceFile }
  | { kind: "node"; node: ts.Node }
  | { kind: "instance"; node: ts.ClassLikeDeclaration };

const external = (specifier: string, chain: string[]): Value => {
  let module = specifier.replace(/^node:/, "");
  if (module === "fs/promises") module = "fs";
  return { kind: "external", module, chain };
};

export function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression;
  return node;
}

export const propertyName = (node: ts.Node): string | undefined =>
  ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)
    ? node.text
    : ts.isPrivateIdentifier(node)
      ? node.text
      : undefined;

/** `require("x")` returns "x". */
function requireSpecifier(node: ts.Expression): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return undefined;
  const [first] = node.arguments;
  return node.expression.text === "require" && first && ts.isStringLiteralLike(first)
    ? first.text
    : undefined;
}

export function createOrigins(project: Project) {
  const { checker } = project;
  const active = new Set<ts.Node>();
  const visiting = new Set<string>();
  const memo = new Map<ts.Node, Value | undefined>();
  const assignments = new Map<ts.SourceFile, Map<string, ts.BinaryExpression[]>>();
  /** Counts answers cut short by a cycle; nothing computed around one is remembered. */
  let cycles = 0;

  function declarationOf(node: ts.Identifier): ts.Declaration | undefined {
    const symbol =
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
    // In JavaScript, `window.config = x` "declares" window. That is not a declaration of ours.
    return symbol?.declarations?.find(
      (declaration) =>
        !ts.isBinaryExpression(declaration) &&
        !ts.isPropertyAccessExpression(declaration) &&
        !ts.isElementAccessExpression(declaration) &&
        !ts.isCallExpression(declaration) &&
        !ts.isIdentifier(declaration),
    );
  }

  function imported(specifier: string, name: string, from: ts.Node): Value | undefined {
    const file = project.resolve(specifier, from.getSourceFile());
    if (!file) return external(specifier, name === "*" || name === "default" ? [] : [name]);
    const module: Value = { kind: "module", file };
    return name === "*" ? module : member(module, name);
  }

  function exported(file: ts.SourceFile, name: string): Value | undefined {
    const key = `${file.fileName}\0${name}`;
    if (visiting.has(key)) {
      cycles++;
      return undefined;
    }
    visiting.add(key);
    try {
      return lookUpExport(file, name);
    } finally {
      visiting.delete(key);
    }
  }

  /** `module.exports = x`, when the file has one. */
  function wholeExport(file: ts.SourceFile): Value | undefined {
    for (const statement of file.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) continue;
      const { left, right, operatorToken } = statement.expression;
      if (operatorToken.kind === ts.SyntaxKind.EqualsToken && left.getText(file) === "module.exports")
        return resolveValue(right);
    }
    return undefined;
  }

  /** What a value is when it is called or constructed: `require("./run")` is its `module.exports`. */
  const callable = (value: Value | undefined): Value | undefined =>
    value?.kind === "module" ? (wholeExport(value.file) ?? value) : value;

  function lookUpExport(file: ts.SourceFile, name: string): Value | undefined {
    let whole: ts.Expression | undefined;
    const reexports: string[] = [];
    const has = (node: ts.Node, kind: ts.SyntaxKind) =>
      ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((modifier) => modifier.kind === kind);

    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) {
            if (declaration.name.text === name)
              return declaration.initializer && resolveValue(declaration.initializer);
          } else if (ts.isObjectBindingPattern(declaration.name)) {
            // export const { a, b } = create()
            for (const element of declaration.name.elements)
              if (ts.isIdentifier(element.name) && element.name.text === name)
                return fromDeclaration(element);
          }
        }
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        has(statement, ts.SyntaxKind.ExportKeyword)
      ) {
        const exportName = has(statement, ts.SyntaxKind.DefaultKeyword) ? "default" : statement.name?.text;
        if (exportName === name) return { kind: "node", node: statement };
      } else if (ts.isExportAssignment(statement)) {
        if (name === "default" || statement.isExportEquals) {
          const value = resolveValue(statement.expression);
          return name === "default" ? value : value && member(value, name);
        }
      } else if (ts.isExportDeclaration(statement)) {
        const from = statement.moduleSpecifier;
        const specifier = from && ts.isStringLiteral(from) ? from.text : undefined;
        if (!statement.exportClause) {
          if (specifier) reexports.push(specifier);
        } else if (ts.isNamedExports(statement.exportClause)) {
          for (const element of statement.exportClause.elements) {
            if (element.name.text !== name) continue;
            const local = element.propertyName ?? element.name;
            if (specifier) return imported(specifier, local.text, statement);
            // the name in `export { db }` stands for the export itself, not for what it exports
            const target = project.checker.getExportSpecifierLocalTargetSymbol(element)?.declarations?.[0];
            if (target && target !== element) return fromDeclaration(target);
            return ts.isIdentifier(local) ? resolveValue(local) : undefined;
          }
        }
      } else if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)) {
        const { left, right, operatorToken } = statement.expression;
        if (operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isPropertyAccessExpression(left))
          continue;
        const target = left.getText(file);
        if (target === "module.exports") whole = right;
        else if (target === `module.exports.${name}` || target === `exports.${name}`)
          return resolveValue(right);
      }
    }
    if (whole) {
      const value = resolveValue(whole);
      return name === "default" ? value : value && member(value, name);
    }
    for (const specifier of reexports) {
      const value = imported(specifier, name, file);
      if (value && value.kind !== "external") return value;
    }
    return undefined;
  }

  function parentClass(cls: ts.ClassLikeDeclaration): ts.ClassLikeDeclaration | undefined {
    const heritage = cls.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword);
    const expression = heritage?.types[0]?.expression;
    const value = expression && callable(resolveValue(expression));
    return value?.kind === "node" && ts.isClassLike(value.node) ? value.node : undefined;
  }

  /** The constructor that runs for `new cls()`, its own or an inherited one. */
  function constructorOf(cls: ts.ClassLikeDeclaration): ts.ConstructorDeclaration | undefined {
    const seen = new Set<ts.Node>();
    for (let current: ts.ClassLikeDeclaration | undefined = cls; current && !seen.has(current); ) {
      seen.add(current);
      const own = current.members.find(ts.isConstructorDeclaration);
      if (own) return own;
      current = parentClass(current);
    }
    return undefined;
  }

  function classMember(
    cls: ts.ClassLikeDeclaration,
    name: string,
    seen = new Set<ts.Node>(),
  ): Value | undefined {
    seen.add(cls);
    for (const element of cls.members) {
      if (element.name && propertyName(element.name) === name) {
        if (ts.isMethodDeclaration(element)) return { kind: "node", node: element };
        if (ts.isPropertyDeclaration(element)) {
          if (element.initializer) return resolveValue(element.initializer);
          if (element.type) return typeValue(element.type);
        }
      }
      if (ts.isConstructorDeclaration(element)) {
        for (const parameter of element.parameters)
          if (ts.isIdentifier(parameter.name) && parameter.name.text === name && parameter.type)
            return typeValue(parameter.type);
      }
    }
    // this.name = ... in the constructor or a method
    let found: Value | undefined;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
        node.left.name.text === name
      )
        found = resolveValue(node.right);
      else ts.forEachChild(node, visit);
    };
    ts.forEachChild(cls, visit);
    const parent = found ? undefined : parentClass(cls);
    return found ?? (parent && !seen.has(parent) ? classMember(parent, name, seen) : undefined);
  }

  /** `owner.name = x` written after `owner` was created, in the same file. */
  function attached(owner: ts.Node, name: string): Value | undefined {
    const file = owner.getSourceFile();
    let byName = assignments.get(file);
    if (!byName) {
      const found = new Map<string, ts.BinaryExpression[]>();
      const visit = (node: ts.Node) => {
        if (
          ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isPropertyAccessExpression(node.left) &&
          ts.isIdentifier(node.left.expression)
        )
          found.set(node.left.name.text, [...(found.get(node.left.name.text) ?? []), node]);
        ts.forEachChild(node, visit);
      };
      visit(file);
      assignments.set(file, found);
      byName = found;
    }
    for (const assignment of byName.get(name) ?? []) {
      const target = resolveValue((assignment.left as ts.PropertyAccessExpression).expression);
      if (target?.kind === "node" && target.node === owner) return resolveValue(assignment.right);
    }
    return undefined;
  }

  function member(base: Value, name: string): Value | undefined {
    if (base.kind === "external") {
      // fs.promises.readFile is the same sink as fs.readFile
      if (base.module === "fs" && name === "promises") return base;
      if (base.module.startsWith("mysql") && name === "promise") return base;
      return { ...base, chain: [...base.chain, name] };
    }
    if (base.kind === "module") return exported(base.file, name);
    if (base.kind === "instance") return classMember(base.node, name);
    const { node } = base;
    if (ts.isClassLike(node)) return classMember(node, name) ?? attached(node, name);
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (!property.name || propertyName(property.name) !== name) continue;
        if (ts.isPropertyAssignment(property)) return resolveValue(property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) return resolveValue(property.name);
        return { kind: "node", node: property };
      }
    }
    return attached(node, name);
  }

  /** The value behind a type annotation such as `db: Pool`. */
  function typeValue(type: ts.TypeNode): Value | undefined {
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return undefined;
    const value = resolveValue(type.typeName);
    if (value?.kind === "node" && ts.isClassLike(value.node)) return { kind: "instance", node: value.node };
    return value?.kind === "external" && value.module !== "global" ? value : undefined;
  }

  /** The `conn` of `pool.getConnection((error, conn) => ...)`. */
  function connectionFrom(parameter: ts.ParameterDeclaration): Value | undefined {
    const fn = parameter.parent;
    const call = fn.parent;
    if (!ts.isCallExpression(call) || !call.arguments.includes(fn as ts.ArrowFunction)) return undefined;
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee) || !/^(?:connect|getConnection)$/.test(callee.name.text))
      return undefined;
    return fn.parameters.indexOf(parameter) === 1 ? resolveValue(callee) : undefined;
  }

  function fromDeclaration(declaration: ts.Declaration): Value | undefined {
    if (ts.isImportClause(declaration))
      return imported((declaration.parent.moduleSpecifier as ts.StringLiteral).text, "default", declaration);
    if (ts.isNamespaceImport(declaration))
      return imported((declaration.parent.parent.moduleSpecifier as ts.StringLiteral).text, "*", declaration);
    if (ts.isImportSpecifier(declaration)) {
      const specifier = declaration.parent.parent.parent.moduleSpecifier as ts.StringLiteral;
      return imported(specifier.text, (declaration.propertyName ?? declaration.name).text, declaration);
    }
    if (ts.isImportEqualsDeclaration(declaration)) {
      const reference = declaration.moduleReference;
      return ts.isExternalModuleReference(reference) && ts.isStringLiteral(reference.expression)
        ? imported(reference.expression.text, "*", declaration)
        : undefined;
    }
    if (ts.isVariableDeclaration(declaration)) {
      if (declaration.initializer) return resolveValue(declaration.initializer);
      return declaration.type && typeValue(declaration.type);
    }
    if (ts.isBindingElement(declaration)) {
      const pattern = declaration.parent;
      const owner = pattern.parent;
      const key = propertyName(declaration.propertyName ?? declaration.name);
      if (!ts.isObjectBindingPattern(pattern) || !key) return undefined;
      const base = ts.isVariableDeclaration(owner)
        ? owner.initializer && resolveValue(owner.initializer)
        : ts.isBindingElement(owner)
          ? fromDeclaration(owner)
          : undefined;
      return base && member(base, key);
    }
    if (ts.isParameter(declaration))
      return declaration.type ? typeValue(declaration.type) : connectionFrom(declaration);
    if (ts.isFunctionDeclaration(declaration) || ts.isClassDeclaration(declaration))
      return { kind: "node", node: declaration };
    return undefined;
  }

  function compute(node: ts.Expression): Value | undefined {
    if (ts.isIdentifier(node)) {
      const declaration = declarationOf(node);
      if (!declaration) return { kind: "external", module: "global", chain: [node.text] };
      return fromDeclaration(declaration);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const name = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : propertyName(node.argumentExpression);
      if (name === undefined) return undefined;
      if (node.expression.kind === ts.SyntaxKind.ThisKeyword) {
        const cls = ts.findAncestor(node, ts.isClassLike);
        return cls && classMember(cls, name);
      }
      const base = resolveValue(node.expression);
      if (!base) return undefined;
      // window.location and globalThis.eval are the globals themselves
      if (
        base.kind === "external" &&
        base.module === "global" &&
        /^(window|globalThis)$/.test(base.chain.join("."))
      )
        return { kind: "external", module: "global", chain: [name] };
      return member(base, name);
    }
    if (ts.isCallExpression(node)) {
      const specifier = requireSpecifier(node);
      if (specifier !== undefined) return imported(specifier, "*", node);
      const callee = callable(resolveValue(node.expression));
      // Angular's inject(Service) gives an instance of the service
      if (
        callee?.kind === "external" &&
        callee.module === "@angular/core" &&
        callee.chain.join() === "inject"
      )
        return node.arguments[0] && resolveValue(node.arguments[0]);
      // promisify(exec) behaves like exec
      if (callee?.kind === "external" && callee.module === "util" && callee.chain.join() === "promisify")
        return node.arguments[0] && resolveValue(node.arguments[0]);
      if (callee?.kind === "external") return callee;
      if (callee?.kind !== "node" || !ts.isFunctionLike(callee.node)) return undefined;
      const body = (callee.node as ts.FunctionLikeDeclaration).body;
      if (!body) return undefined;
      if (!ts.isBlock(body)) return resolveValue(body);
      // a factory: `function db() { return new Pool(); }`
      const returns = body.statements.filter(ts.isReturnStatement);
      return returns.length === 1 && returns[0]!.expression
        ? resolveValue(returns[0]!.expression)
        : undefined;
    }
    if (ts.isNewExpression(node)) {
      const callee = callable(resolveValue(node.expression));
      // `new Set([...])` keeps its members, for allowlist checks
      if (callee?.kind === "external" && callee.module === "global" && callee.chain.join() === "Set")
        return { kind: "node", node };
      if (callee?.kind === "external") return callee;
      return callee?.kind === "node" && ts.isClassLike(callee.node)
        ? { kind: "instance", node: callee.node }
        : undefined;
    }
    if (
      ts.isObjectLiteralExpression(node) ||
      ts.isArrayLiteralExpression(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isClassExpression(node)
    )
      return { kind: "node", node };
    return undefined;
  }

  function resolveValue(expression: ts.Expression): Value | undefined {
    const node = unwrap(expression);
    if (memo.has(node)) return memo.get(node);
    if (active.has(node)) {
      cycles++; // cyclic definition
      return undefined;
    }
    active.add(node);
    const before = cycles;
    try {
      const value = compute(node);
      if (cycles === before) memo.set(node, value);
      return value;
    } finally {
      active.delete(node);
    }
  }

  /** `"pg:Pool.query"`, `"global:eval"`, or undefined for values from the input itself. */
  function originOf(expression: ts.Expression): string | undefined {
    const value = resolveValue(expression);
    if (value?.kind !== "external") return undefined;
    const chain = value.chain[0] === "default" && value.chain.length > 1 ? value.chain.slice(1) : value.chain;
    return `${value.module}:${chain.join(".") || "default"}`;
  }

  const callableOf = (expression: ts.Expression) => callable(resolveValue(expression));

  return { resolveValue, callableOf, constructorOf, originOf, declarationOf };
}

export type Origins = ReturnType<typeof createOrigins>;
