import ts from "typescript";
import type { Project } from "./virtual.ts";

/** TypeScript's own answer: a file that is no module shares its globals with every other script. */
const isModule = (source: ts.SourceFile) =>
  ts.isExternalModule(source) ||
  (source as { commonJsModuleIndicator?: ts.Node }).commonJsModuleIndicator !== undefined;

/** The specifiers a file loads: `import`, `export from`, `require` and `import()`. */
function specifiersOf(source: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const pending: ts.Node[] = [source];
  while (pending.length) {
    const node = pending.pop()!;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const from = node.moduleSpecifier;
      if (from && ts.isStringLiteralLike(from)) specifiers.push(from.text);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteralLike(node.expression)) {
      specifiers.push(node.expression.text);
    } else if (ts.isCallExpression(node)) {
      const { expression } = node;
      const loads =
        expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expression) && expression.text === "require");
      const [first] = node.arguments;
      if (loads && first && ts.isStringLiteralLike(first)) specifiers.push(first.text);
    }
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return specifiers;
}

function identifiersOf(source: ts.SourceFile): ts.Identifier[] {
  const identifiers: ts.Identifier[] = [];
  const pending: ts.Node[] = [source];
  while (pending.length) {
    const node = pending.pop()!;
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return identifiers;
}

/** The names a script makes global. */
function declaredBy(script: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const add = (name: ts.Node) => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name))
      for (const element of name.elements) if (ts.isBindingElement(element)) add(element.name);
  };
  for (const statement of script.statements) {
    if (ts.isVariableStatement(statement))
      for (const declaration of statement.declarationList.declarations) add(declaration.name);
    else {
      const { name } = statement as ts.FunctionDeclaration;
      if (name) add(name);
    }
  }
  return names;
}

/** Which files use a global that a script declares; identifiers are read once, and only if asked. */
function globalUsers(project: Project) {
  let identifiers: Map<string, ts.Identifier[]> | undefined;
  return (script: ts.SourceFile): Set<ts.SourceFile> => {
    const names = declaredBy(script);
    const users = new Set<ts.SourceFile>();
    if (!names.size) return users;
    if (!identifiers) {
      identifiers = new Map();
      for (const source of project.sources)
        for (const identifier of identifiersOf(source)) {
          const known = identifiers.get(identifier.text);
          if (known) known.push(identifier);
          else identifiers.set(identifier.text, [identifier]);
        }
    }
    for (const name of names)
      for (const identifier of identifiers.get(name) ?? []) {
        const source = identifier.getSourceFile();
        if (source === script || users.has(source)) continue;
        const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
          ? project.checker.getShorthandAssignmentValueSymbol(identifier.parent)
          : project.checker.getSymbolAtLocation(identifier);
        if (symbol?.declarations?.some((d) => d.getSourceFile() === script)) users.add(source);
      }
    return users;
  };
}

/**
 * The files whose walk can report something in `focus`: itself, everything that loads it, directly or
 * not, and, where one of those is no module, everything that uses what it declares.
 */
export function walkedFor(project: Project, focus: ts.SourceFile): ReadonlySet<ts.SourceFile> {
  const loadedBy = new Map<ts.SourceFile, ts.SourceFile[]>();
  for (const source of project.sources) {
    for (const specifier of specifiersOf(source)) {
      const target = project.resolve(specifier, source);
      if (!target) continue;
      const known = loadedBy.get(target);
      if (known) known.push(source);
      else loadedBy.set(target, [source]);
    }
  }
  const usersOf = globalUsers(project);
  const walked = new Set([focus]);
  for (const source of walked) {
    for (const importer of loadedBy.get(source) ?? []) walked.add(importer);
    if (!isModule(source)) for (const user of usersOf(source)) walked.add(user);
  }
  return walked;
}
