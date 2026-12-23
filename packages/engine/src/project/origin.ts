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

  function declarationOf(node: ts.Identifier): ts.Declaration | undefined {
    const symbol =
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
    return symbol?.declarations?.[0];
  }

  function imported(specifier: string, name: string, from: ts.Node): Value | undefined {
    const file = project.resolve(specifier, from.getSourceFile());
    if (!file) return external(specifier, name === "*" || name === "default" ? [] : [name]);
    const module: Value = { kind: "module", file };
    return name === "*" ? module : member(module, name);
  }

  function exported(file: ts.SourceFile, name: string): Value | undefined {
    let whole: ts.Expression | undefined;
    const reexports: string[] = [];
    const has = (node: ts.Node, kind: ts.SyntaxKind) =>
      ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((modifier) => modifier.kind === kind);

    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
        for (const declaration of statement.declarationList.declarations)
          if (ts.isIdentifier(declaration.name) && declaration.name.text === name)
            return declaration.initializer && resolveValue(declaration.initializer);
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

  function classMember(cls: ts.ClassLikeDeclaration, name: string): Value | undefined {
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
    return found;
  }

  function member(base: Value, name: string): Value | undefined {
    if (base.kind === "external") {
      // fs.promises.readFile is the same sink as fs.readFile
      if (base.module === "fs" && name === "promises") return base;
      return { ...base, chain: [...base.chain, name] };
    }
    if (base.kind === "module") return exported(base.file, name);
    if (base.kind === "instance") return classMember(base.node, name);
    const { node } = base;
    if (ts.isClassLike(node)) return classMember(node, name);
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        if (!property.name || propertyName(property.name) !== name) continue;
        if (ts.isPropertyAssignment(property)) return resolveValue(property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) return resolveValue(property.name);
        return { kind: "node", node: property };
      }
    }
    return undefined;
  }

  /** The value behind a type annotation such as `db: Pool`. */
  function typeValue(type: ts.TypeNode): Value | undefined {
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return undefined;
    const value = resolveValue(type.typeName);
    if (value?.kind === "node" && ts.isClassLike(value.node)) return { kind: "instance", node: value.node };
    return value?.kind === "external" && value.module !== "global" ? value : undefined;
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
    if (ts.isParameter(declaration)) return declaration.type && typeValue(declaration.type);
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
      const callee = resolveValue(node.expression);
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
      const callee = resolveValue(node.expression);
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
    if (active.has(node)) return undefined; // cyclic definition
    active.add(node);
    try {
      return compute(node);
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

  return { resolveValue, originOf, declarationOf };
}

export type Origins = ReturnType<typeof createOrigins>;
