import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { submissionFiles } from "../export.ts";

const at = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const held = at("benchmarks/ground-truth/openuserjs.json");

// a handed-over copy has neither the held files nor a git directory
describe.skipIf(!existsSync(held))("the copy that is handed over", () => {
  it("names no held weakness in any of its files", () => {
    const ids: string[] = JSON.parse(readFileSync(held, "utf8")).map((entry: { id: string }) => entry.id);
    const said = [...ids, "| openuserjs `", "re-parse"];
    const leaks = submissionFiles()
      .filter((file) => !/\.(png|pdf|docx|pptx)$/.test(file) && !file.startsWith("benchmarks/test/export"))
      .flatMap((file) => {
        const text = readFileSync(at(file), "utf8");
        return said.filter((words) => text.includes(words)).map((words) => `${file}: ${words}`);
      });
    expect(submissionFiles().filter((file) => /openuserjs/i.test(file))).toEqual([]);
    expect(leaks).toEqual([]);
  });
});
