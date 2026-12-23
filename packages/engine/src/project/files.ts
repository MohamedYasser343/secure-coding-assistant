/** Which paths are worth reading, for every front end. No compiler here: the web UI imports this. */

export const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
/** Configuration is read as data: `package.json`, a tsconfig and whatever it extends, by any name. */
const DATA = /\.json$/i;
/** A larger `.json` file is data of the project's own, not configuration. */
export const MAX_DATA_BYTES = 1024 * 1024;

const NEVER = new Set(["node_modules", ".git"]);
const GENERATED = new Set(["dist", "build", "out", "coverage", ".next"]);

/** The one spelling of a path that results use. */
export const normalizePath = (path: string) =>
  path
    .replaceAll("\\", "/")
    .replace(/^(?:\.?\/)+/, "")
    .replace(/\/\.?(?=\/)/g, "");

export type PathKind = "read" | "generated" | "ignore";

/** `path` is "/"-separated and relative to the project root. */
export function pathKind(path: string): PathKind {
  const parts = path.split("/");
  const name = parts.pop()!;
  if (parts.some((part) => NEVER.has(part)) || !(CODE.test(name) || DATA.test(name))) return "ignore";
  return parts.some((part) => GENERATED.has(part)) ? "generated" : "read";
}
