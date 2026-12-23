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

/**
 * The files whose walk can report something in `focus`: itself and everything that loads it, directly or
 * not. Once one of those is no module, its names are visible everywhere, so then every file.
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
  const walked = new Set([focus]);
  for (const source of walked) {
    if (!isModule(source)) return new Set(project.sources);
    for (const importer of loadedBy.get(source) ?? []) walked.add(importer);
  }
  return walked;
}
