// Throwaway check: does the pinned TypeScript compiler run in a browser worker over an in-memory host?
import ts from "typescript";

const files = new Map([
  ["/a.ts", "export const x = 1"],
  ["/b.ts", "import {x} from './a'; x;"],
]);
const options: ts.CompilerOptions = {
  noLib: true,
  types: [],
  moduleResolution: ts.ModuleResolutionKind.Bundler,
};
const host: ts.CompilerHost = {
  getSourceFile: (name, target) => {
    const text = files.get(name);
    return text === undefined ? undefined : ts.createSourceFile(name, text, target, true);
  },
  getDefaultLibFileName: () => "/lib.d.ts",
  writeFile: () => {},
  getCurrentDirectory: () => "/",
  getCanonicalFileName: (name) => name,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => "\n",
  fileExists: (name) => files.has(name),
  readFile: (name) => files.get(name),
};
const program = ts.createProgram([...files.keys()], options, host);
const checker = program.getTypeChecker();
const use = (program.getSourceFile("/b.ts")!.statements[1] as ts.ExpressionStatement).expression;
let symbol = checker.getSymbolAtLocation(use);
if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
const declaredIn = symbol?.declarations?.[0]?.getSourceFile().fileName;
postMessage({ resolved: declaredIn === "/a.ts", version: ts.version });
