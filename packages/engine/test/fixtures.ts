import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { SourceFile } from "../src/index.ts";

const ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));

function read(directory: string): SourceFile[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(directory, name)).isFile())
    .map((name) => ({
      path: relative(directory, join(directory, name)),
      content: readFileSync(join(directory, name), "utf8"),
    }));
}

/** Every `fixtures/<rule-id>/<case>/{vulnerable,fixed}/` pair. */
export function loadFixtures() {
  return readdirSync(ROOT).flatMap((ruleId) =>
    readdirSync(join(ROOT, ruleId)).map((name) => ({
      ruleId,
      name,
      vulnerable: read(join(ROOT, ruleId, name, "vulnerable")),
      fixed: read(join(ROOT, ruleId, name, "fixed")),
    })),
  );
}
