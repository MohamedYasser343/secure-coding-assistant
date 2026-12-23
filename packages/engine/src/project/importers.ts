import ts from "typescript";
import type { Project } from "./virtual.ts";

/** The specifiers a file loads: `import`, `export from`, `require` and `import()`. */
function specifiersOf(source: ts.SourceFile): { specifiers: string[]; module: boolean } {
  const specifiers: string[] = [];
  let module = false;
  const pending: ts.Node[] = [source];
  while (pending.length) {
    const node = pending.pop()!;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) {
      module = true;
      const from = (node as ts.ImportDeclaration).moduleSpecifier;
      if (from && ts.isStringLiteralLike(from)) specifiers.push(from.text);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteralLike(node.expression)) {
      module = true;
      specifiers.push(node.expression.text);
    } else if (ts.isCallExpression(node)) {
      const { expression } = node;
      const loads =
        expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(expression) && expression.text === "require");
      const [first] = node.arguments;
      if (loads && first && ts.isStringLiteralLike(first)) {
        module = true;
        specifiers.push(first.text);
      }
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const { text } = node.expression;
      if (text === "exports" || (text === "module" && node.name.text === "exports")) module = true;
    } else if ((ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Export) !== 0) {
      module = true;
    }
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return { specifiers, module };
}

/**
 * The files whose walk can report something in `focus`: itself and everything that loads it, directly or
 * not. A file that is no module shares its globals with all others, so then every file.
 */
export function walkedFor(project: Project, focus: ts.SourceFile): ReadonlySet<ts.SourceFile> {
  const loadedBy = new Map<ts.SourceFile, ts.SourceFile[]>();
  for (const source of project.sources) {
    const { specifiers, module } = specifiersOf(source);
    if (source === focus && !module) return new Set(project.sources);
    for (const specifier of specifiers) {
      const target = project.resolve(specifier, source);
      if (!target) continue;
      const known = loadedBy.get(target);
      if (known) known.push(source);
      else loadedBy.set(target, [source]);
    }
  }
  const walked = new Set([focus]);
  for (const source of walked) for (const importer of loadedBy.get(source) ?? []) walked.add(importer);
  return walked;
}
