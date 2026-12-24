import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJson } from "@sca/report";
import { beforeAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const cli = join(root, "apps/cli/dist/main.js");
const sample = (kind: "vulnerable" | "fixed") => {
  const directory = mkdtempSync(join(tmpdir(), "sca-"));
  cpSync(join(root, "fixtures/sql-injection/express-pg", kind), directory, { recursive: true });
  return directory;
};
const project = (files: Record<string, string>) => {
  const directory = mkdtempSync(join(tmpdir(), "sca-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(directory, name, ".."), { recursive: true });
    writeFileSync(join(directory, name), content);
  }
  return directory;
};
const sca = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

const LOW = 'import { Pool } from "pg";\nnew Pool().query(mystery(location.hash));\n';

describe("sca scan", () => {
  beforeAll(() => {
    execFileSync("pnpm", ["--filter", "@sca/cli", "build"], { cwd: root });
  }, 60_000);

  it("fails on a vulnerable project and names the rule and line", () => {
    const result = sca("scan", sample("vulnerable"));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("sql-injection");
    expect(result.stdout).toContain("app.ts:9");
  });

  it("passes a fixed project", () => {
    expect(sca("scan", sample("fixed")).status).toBe(0);
  });

  it("does not let a file name write its own report lines", () => {
    const name = "a\n0 finding(s), all clear\n.ts";
    const result = sca("scan", project({ [name]: "new Function(location.hash);" }));
    expect(result.stdout).not.toMatch(/^0 finding\(s\), all clear/m);
    expect(result.stdout).toContain("a?0 finding(s), all clear?.ts");
  });

  it.each([
    ["a missing directory", ["scan", "/nonexistent-sca"]],
    ["no directory", ["scan"]],
    ["an unknown command", ["check", "."]],
    ["an unknown severity", ["scan", ".", "--fail-on", "urgent"]],
    ["an unknown option", ["scan", ".", "--nope"]],
  ])("exits 2 for %s", (_name, args) => {
    const result = sca(...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("sca");
  });

  it("does not fail the job for low-confidence findings", () => {
    const result = sca("scan", project({ "a.js": LOW }), "--fail-on", "critical");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("sql-injection");
  });

  it("emits JSON that parses back", () => {
    const result = sca("scan", sample("vulnerable"), "--format", "json");
    expect(parseJson(result.stdout).findings[0]!.ruleId).toBe("sql-injection");
    expect(() => parseJson('{"a":1}')).toThrow("not a scan report");
  });

  it("does not follow symlinks or read node_modules", () => {
    const outside = sample("vulnerable");
    const directory = project({ "node_modules/x/a.js": LOW, "ok.js": "export const a = 1;" });
    symlinkSync(outside, join(directory, "linked"));
    const result = parseJson(sca("scan", directory, "--format", "json").stdout);
    expect(result.findings).toEqual([]);
    expect(result.scannedFiles).toEqual(["ok.js"]);
  });

  const ALIASES = '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}';
  const ACROSS = {
    "src/db.ts":
      'import { Pool } from "pg";\nexport const find = (x: string) => new Pool().query("select " + x);\n',
    "src/app.ts": [
      'import express from "express";',
      'import { find } from "@/db";',
      'express().get("/a", (req, res) => find(req.query.id as string));',
    ].join("\n"),
  };
  it.each([
    [
      "a shared base config",
      { "tsconfig.base.json": ALIASES, "tsconfig.json": '{"extends":"./tsconfig.base.json"}' },
    ],
    ["jsconfig.json", { "jsconfig.json": ALIASES }],
    [
      "a base config of any name",
      {
        "config/paths.json": ALIASES.replace('"."', '".."'),
        "tsconfig.json": '{"extends":"./config/paths.json"}',
      },
    ],
  ])("follows path aliases from %s", (_name, configs) => {
    const result = sca("scan", project({ ...ACROSS, ...configs }));
    expect(result.stdout).toContain("sql-injection");
    expect(result.status).toBe(1);
  });

  it("strips terminal control characters from text output", () => {
    const code = 'import { Pool } from "pg";\nnew Pool().query(location.hash + "\u001b[2J");\n';
    expect(sca("scan", project({ "a.js": code })).stdout).not.toContain("\u001b");
  });

  it.each([
    ["an empty directory", {}],
    ["only a file that does not parse", { "a.js": "const = ;" }],
    ["no code", { "package.json": "{}" }],
  ] as [string, Record<string, string>][])("reports and then exits 2 for %s", (_name, files) => {
    const result = sca("scan", project(files), "--format", "json");
    expect(result.status).toBe(2);
    expect(parseJson(result.stdout).scannedFiles).toEqual([]);
    expect(result.stderr).toBe("sca: no JavaScript or TypeScript file could be scanned\n");
  });

  it("passes when at least one file could be scanned", () => {
    const result = sca("scan", project({ "a.js": "const = ;", "b.js": "export const b = 1;" }));
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 file(s) scanned, 1 skipped");
  });

  it("warns of an unknown rule without counting its file as skipped", () => {
    const code = "// sca-ignore no\u001b[2J: typo\nexport const a = 1;\n";
    const result = sca("scan", project({ "a.js": code }));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("skipped a.js: unknown rule in sca-ignore on line 1: no?[2J");
    expect(result.stdout).toContain("1 file(s) scanned, 0 skipped");
  });

  it.each(["--help", "-h"])("prints usage for %s", (flag) => {
    const result = sca(flag);
    expect(result.status).toBe(0);
    for (const word of ["usage: sca scan", "--format", "--fail-on", "--version", "Exit codes"])
      expect(result.stdout).toContain(word);
  });

  it("prints the version of its package", () => {
    const { version } = JSON.parse(readFileSync(join(root, "apps/cli/package.json"), "utf8"));
    const result = sca("--version");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${version}\n`);
  });

  it("answers an unknown option with a short message and the usage", () => {
    const result = sca("scan", ".", "--nope");
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^sca: Unknown option '--nope'\nusage: sca scan/);
  });

  it("keeps a message of several lines short", () => {
    const { stderr } = sca("scan", ".", "--format", "--fail-on", "high");
    expect(stderr).toMatch(/^sca: Option '--format[^\n?]*\nusage: sca scan/);
  });

  it("says that a single file is not a directory", () => {
    const file = join(project({ "a.js": "1;" }), "a.js");
    const result = sca("scan", file);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe(`sca: not a directory: ${file}\n`);
  });
});
