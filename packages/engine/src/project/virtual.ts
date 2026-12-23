import ts from "typescript";
import type { AnalyzeOptions, Limits, SkippedFile, SourceFile } from "../types.ts";

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const JS = /\.(?:[cm]?js|jsx)$/i;
const DECLARATION = /\.d\.[cm]?ts$/i;
/** The walkers are recursive; anything nested deeper than this would exhaust the stack. */
const MAX_DEPTH = 1000;
const GENERATED_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", ".next", ".git"]);

export interface Project {
  program: ts.Program;
  checker: ts.TypeChecker;
  /** Files to analyse, in input order. */
  sources: ts.SourceFile[];
  skipped: SkippedFile[];
  /** The input file an import specifier points to, if it points into the input. */
  resolve(specifier: string, from: ts.SourceFile): ts.SourceFile | undefined;
  /** The range a package.json asks for; the shallowest one that names it wins. */
  dependencyVersion(name: string): string | undefined;
}

const normalize = (path: string) =>
  path
    .replaceAll("\\", "/")
    .replace(/^(?:\.?\/)+/, "")
    .replace(/\/\.?(?=\/)/g, "");

function isMinified(path: string, content: string): boolean {
  if (/\.min\.[cm]?js$/i.test(path)) return true;
  return content.length > 5000 && content.length / content.split("\n").length > 500;
}

/** TextEncoder is not in the ES library the engine is checked against. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function skipReason(path: string, content: string, limits: Limits, language: string): string | undefined {
  if (path.split("/").some((part) => GENERATED_DIRS.has(part))) return "dependency or build output";
  if (content.length > limits.maxFileBytes || utf8Length(content) > limits.maxFileBytes)
    return `larger than ${limits.maxFileBytes} bytes`;
  if (content.includes("\0")) return "binary file";
  if (isMinified(path, content)) return "minified file";
  if (language === "javascript" && !JS.test(path)) return "not the selected language";
  if (language === "typescript" && JS.test(path)) return "not the selected language";
  return undefined;
}

function tooDeep(source: ts.SourceFile): boolean {
  const pending: [ts.Node, number][] = [[source, 0]];
  while (pending.length) {
    const [node, depth] = pending.pop()!;
    if (depth > MAX_DEPTH) return true;
    ts.forEachChild(node, (child) => {
      pending.push([child, depth + 1]);
    });
  }
  return false;
}

interface Aliases {
  baseUrl?: string;
  paths?: ts.MapLike<string[]>;
  /** The folder of the config that wrote `paths`, which they are relative to without a `baseUrl`. */
  pathsFrom?: string;
}

/** `path` as written in a config in `directory`, as an absolute path of the input. */
function fromDirectory(directory: string, path: string): string {
  const parts = directory.split("/").filter(Boolean);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** `paths` and `baseUrl` of a config, with what it inherits from other configs of the input. */
function aliasesOf(files: Map<string, string>, config: string, seen = new Set<string>()): Aliases {
  const text = files.get(config);
  if (text === undefined || seen.has(config)) return {};
  seen.add(config);
  const json = ts.parseConfigFileTextToJson(config, text).config;
  const directory = config.slice(0, config.lastIndexOf("/")) || "/";
  let result: Aliases = {};
  for (const base of [json?.extends].flat()) {
    // a package in node_modules is not part of the input
    if (typeof base !== "string" || !base.startsWith(".")) continue;
    const target = fromDirectory(directory, base);
    const file = files.has(target) ? target : `${target}.json`;
    result = { ...result, ...aliasesOf(files, file, seen) };
  }
  const { baseUrl, paths } = json?.compilerOptions ?? {};
  if (typeof baseUrl === "string") result.baseUrl = fromDirectory(directory, baseUrl);
  if (paths) Object.assign(result, { paths, pathsFrom: directory });
  return result;
}

/** The compiler options for resolving an import written in `file`: its nearest config decides. */
function aliasResolver(files: Map<string, string>, options: ts.CompilerOptions) {
  const byDirectory = new Map<string, ts.CompilerOptions>();
  const forDirectory = (directory: string): ts.CompilerOptions => {
    let known = byDirectory.get(directory);
    if (known) return known;
    const config = ["tsconfig.json", "jsconfig.json"]
      .map((name) => `${directory}/${name}`)
      .find((path) => files.has(path));
    if (config) {
      const { baseUrl, paths, pathsFrom } = aliasesOf(files, config);
      const base = baseUrl ?? pathsFrom;
      known = base ? { ...options, baseUrl: base, ...(paths ? { paths } : {}) } : options;
    } else known = directory ? forDirectory(directory.slice(0, directory.lastIndexOf("/"))) : options;
    byDirectory.set(directory, known);
    return known;
  };
  return (file: string) => forDirectory(file.slice(0, file.lastIndexOf("/")));
}

export function createProject(
  input: SourceFile[],
  limits: Limits,
  language: NonNullable<AnalyzeOptions["language"]> = "auto",
): Project {
  const files = new Map<string, string>();
  const code: string[] = [];
  const skipped: SkippedFile[] = [];

  for (const file of input) {
    const path = normalize(file.path);
    if (path.split("/").includes("..")) {
      skipped.push({ file: path, reason: "path leaves the project" });
      continue;
    }
    if (!CODE.test(path)) {
      files.set(`/${path}`, file.content); // configuration, read as data
      continue;
    }
    const reason = skipReason(path, file.content, limits, language);
    if (reason) skipped.push({ file: path, reason });
    else if (code.length >= limits.maxFiles && !DECLARATION.test(path))
      skipped.push({ file: path, reason: `file limit of ${limits.maxFiles} reached` });
    else {
      files.set(`/${path}`, file.content);
      if (!DECLARATION.test(path)) code.push(`/${path}`);
    }
  }

  const options: ts.CompilerOptions = {
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    noLib: true,
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext,
  };
  // Parsed first and one by one, so that one hostile file cannot take the whole program down.
  const parsed = new Map<string, ts.SourceFile>();
  const rejected = new Set<string>();
  for (const name of code) {
    let reason: string | undefined;
    try {
      const source = ts.createSourceFile(name, files.get(name)!, ts.ScriptTarget.ESNext, true);
      if (tooDeep(source)) reason = "too deeply nested to analyse";
      else parsed.set(name, source);
    } catch {
      reason = "could not be parsed";
    }
    if (!reason) continue;
    skipped.push({ file: name.slice(1), reason });
    rejected.add(name);
    files.delete(name);
  }
  const host: ts.CompilerHost = {
    getSourceFile: (name, target) => {
      const known = parsed.get(name);
      if (known) return known;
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
  const accepted = code.filter((name) => !rejected.has(name));
  // the checker takes one set of options; `resolve` below picks the right config per file
  const optionsFor = aliasResolver(files, options);
  const program = ts.createProgram(accepted, optionsFor("/root"), host);

  const sources: ts.SourceFile[] = [];
  for (const name of accepted) {
    const source = program.getSourceFile(name);
    if (source && program.getSyntacticDiagnostics(source).length === 0) sources.push(source);
    else skipped.push({ file: name.slice(1), reason: "syntax error" });
  }

  const resolved = new Map<string, ts.SourceFile | undefined>();
  const resolve = (specifier: string, from: ts.SourceFile) => {
    const key = `${from.fileName}\0${specifier}`;
    if (!resolved.has(key)) {
      const target = ts.resolveModuleName(
        specifier,
        from.fileName,
        optionsFor(from.fileName),
        host,
      ).resolvedModule;
      resolved.set(key, target && program.getSourceFile(target.resolvedFileName));
    }
    return resolved.get(key);
  };
  const manifests = [...files]
    .filter(([path]) => path.endsWith("/package.json"))
    .sort(([a], [b]) => a.split("/").length - b.split("/").length)
    .map(([, content]) => {
      try {
        return JSON.parse(content) as Record<string, Record<string, string> | undefined>;
      } catch {
        return {};
      }
    });
  const dependencyVersion = (name: string) =>
    manifests
      .map((m) => m?.["dependencies"]?.[name] ?? m?.["devDependencies"]?.[name])
      .find((range) => typeof range === "string");
  return { program, checker: program.getTypeChecker(), sources, skipped, resolve, dependencyVersion };
}
