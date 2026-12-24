/** `node benchmarks/tables.ts`: every figure of the evaluation, computed from the files. */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PROJECTS } from "./fetch.ts";
import { sheet } from "./pool.ts";
import { type Count, type Pool, type Score, score, type Tool, type Vulnerability } from "./score.ts";
import { bothScanned } from "./semgrep.ts";

interface Table {
  head: string[];
  rows: string[][];
}

const SETS = ["development", "held-out"] as const;
const TOOLS: Record<Tool, string> = { sca: "This tool", semgrep: "Semgrep CE" };
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const json = async (path: string) =>
  existsSync(here(path)) ? JSON.parse(await readFile(here(path), "utf8")) : null;
const share = ({ ok, of }: Count) => (of ? `${ok}/${of} (${Math.round((100 * ok) / of)}%)` : "0/0");

async function load(set: string) {
  const pooled: Pool = { rows: [], tools: new Map(), confidence: new Map() };
  const truth: Record<string, Vulnerability[]> = {};
  const scanned: Record<string, { sca: string[]; semgrep: string[] }> = {};
  const projects = [];
  for (const project of PROJECTS.filter((p) => p.set === set)) {
    const { name } = project;
    const own = await sheet(name);
    pooled.rows.push(...own.rows);
    for (const [key, value] of own.tools) pooled.tools.set(key, value);
    for (const [key, value] of own.confidence) pooled.confidence.set(key, value);
    const sca = await json(`./results/sca/${name}.json`);
    const semgrep = await json(`./results/semgrep/${name}.json`);
    truth[name] = (await json(`./ground-truth/${name}.json`)) ?? [];
    scanned[name] = { sca: sca.scanned, semgrep: semgrep.scanned };
    projects.push({ ...project, sca, semgrep });
  }
  return { pooled, truth, scanned, projects };
}

const data = Object.fromEntries(await Promise.all(SETS.map(async (set) => [set, await load(set)] as const)));
const whole: Record<string, Record<Tool, Score>> = {};
const shared: Record<string, Record<Tool, Score>> = {};
for (const set of SETS) {
  const { pooled, truth, scanned } = data[set]!;
  const both = bothScanned(pooled.rows, truth, scanned);
  const per = (rows: Pool["rows"], listed: typeof truth) => ({
    sca: score(rows, pooled, listed, "sca"),
    semgrep: score(rows, pooled, listed, "semgrep"),
  });
  whole[set] = per(pooled.rows, truth);
  shared[set] = per(both.rows, both.truth);
}

const comparison = (scores: typeof whole): Table => ({
  head: ["Set", "Tool", "Precision", "Recall"],
  rows: SETS.flatMap((set) =>
    (["sca", "semgrep"] as const).map((tool) => [
      set,
      TOOLS[tool],
      share(scores[set]![tool].precision),
      share(scores[set]![tool].recall),
    ]),
  ),
});

const types = [...new Set(SETS.flatMap((set) => Object.keys(whole[set]!.sca.byType)))];
const none = { precision: { ok: 0, of: 0 }, recall: { ok: 0, of: 0 } };

const tables: Record<string, Table> = {
  projects: {
    head: ["Project", "Set", "Kind", "Files read", "Listed (supported + other)", "This tool", "Semgrep CE"],
    rows: SETS.flatMap((set) =>
      data[set]!.projects.map((p) => {
        const listed = data[set]!.truth[p.name]!;
        const supported = listed.filter((entry) => entry.type !== "unsupported").length;
        return [
          p.name,
          set,
          p.kind,
          String(p.sca.scannedFiles),
          listed.length ? `${supported} + ${listed.length - supported}` : "no list",
          `${(p.sca.durationMs / 1000).toFixed(1)} s`,
          `${(p.semgrep.durationMs / 1000).toFixed(1)} s`,
        ];
      }),
    ),
  },
  headline: comparison(whole),
  shared: comparison(shared),
  types: {
    head: [
      "Type",
      "Precision, development",
      "Recall, development",
      "Precision, held-out",
      "Recall, held-out",
    ],
    rows: types.map((type) => [
      type,
      ...SETS.flatMap((set) => {
        const own = whole[set]!.sca.byType[type] ?? none;
        return [share(own.precision), share(own.recall)];
      }),
    ]),
  },
  confidence: {
    head: ["Confidence", "Precision, development", "Precision, held-out"],
    rows: (["high", "medium", "low"] as const).map((level) => [
      level,
      ...SETS.map((set) => share(whole[set]!.sca.byConfidence[level])),
    ]),
  },
  areas: {
    head: ["Code", "Tool", "Precision, development", "Precision, held-out"],
    rows: (["production", "test", "vendored", "codefix"] as const).flatMap((area) =>
      (["sca", "semgrep"] as const).map((tool) => [
        area,
        TOOLS[tool],
        ...SETS.map((set) => share(whole[set]![tool].byArea[area])),
      ]),
    ),
  },
  outside: {
    head: ["Project", "Semgrep findings outside the eleven types", "Semgrep errors"],
    rows: SETS.flatMap((set) =>
      data[set]!.projects.map((p) => [
        p.name,
        String(p.semgrep.findings.filter((f: { ruleId: string }) => f.ruleId === "unsupported").length),
        String(p.semgrep.errors),
      ]),
    ),
  },
};

// What a tool's true positives are, and what each project's list lost: production code only.
const toolNames = ["sca", "semgrep"] as const;
tables["breakdown"] = {
  head: [
    "Set",
    "Tool",
    "True positives",
    "First line of a listed entry",
    "Another line of one",
    "Not on a list",
    "False positives",
  ],
  rows: SETS.flatMap((set) =>
    toolNames.map((tool) => {
      const { pooled } = data[set]!;
      const own = pooled.rows.filter((r) => r.area === "production" && pooled.tools.get(r.key)?.has(tool));
      const right = own.filter((r) => r.verdict === "tp");
      const listed = right.filter((r) => r.matches);
      const entries = new Set(listed.map((r) => r.matches)).size;
      return [
        set,
        TOOLS[tool],
        String(right.length),
        String(entries),
        String(listed.length - entries),
        String(right.length - listed.length),
        String(own.length - right.length),
      ];
    }),
  ),
};
tables["found"] = {
  head: ["Project", "Set", "Found by this tool", "Found by Semgrep CE"],
  rows: SETS.flatMap((set) =>
    data[set]!.projects.filter((p) => data[set]!.truth[p.name]!.length).map((p) => {
      const { pooled, truth } = data[set]!;
      const rows = pooled.rows.filter((r) => r.project === p.name);
      const only = { [p.name]: truth[p.name]! };
      return [p.name, set, ...toolNames.map((tool) => share(score(rows, pooled, only, tool).recall))];
    }),
  ),
};

// Why this tool missed what it missed: could it see the file at all?
tables["misses"] = {
  head: ["Set", "Type", "Missed", "Listed in a file the tool read", "Listed only in files it does not read"],
  rows: SETS.flatMap((set) => {
    const { truth, scanned } = data[set]!;
    const missed = new Set(whole[set]!.sca.missed);
    const entries = Object.entries(truth).flatMap(([project, list]) =>
      list
        .filter((entry) => missed.has(entry.id))
        .map((entry) => ({
          type: entry.type,
          read: entry.locations.some((at) => scanned[project]!.sca.includes(at.file)),
        })),
    );
    return [...new Set(entries.map((entry) => entry.type))].sort().map((type) => {
      const own = entries.filter((entry) => entry.type === type);
      const read = own.filter((entry) => entry.read).length;
      return [set, type, String(own.length), String(read), String(own.length - read)];
    });
  }),
};

// How much of Semgrep's result is one ruleset's: its findings, without those only p/nodejsscan reports.
const only = new Set<string>(await json("./results/nodejsscan-only.json"));
tables["rulesets"] = {
  head: ["Set", "Semgrep CE rules", "Precision", "Recall"],
  rows: SETS.flatMap((set) => {
    const { pooled, truth, projects } = data[set]!;
    const otherwise = new Set(
      projects.flatMap((p) =>
        p.semgrep.findings
          .filter((f: { rule: string }) => !only.has(f.rule))
          .map(
            (f: { ruleId: string; file: string; line: number }) =>
              `${p.name}:${f.ruleId}:${f.file}:${f.line}`,
          ),
      ),
    );
    const tools = new Map(
      [...pooled.tools].map(([key, found]) => {
        const rest = new Set(found);
        if (!otherwise.has(key)) rest.delete("semgrep");
        return [key, rest] as const;
      }),
    );
    const without = score(pooled.rows, { tools, confidence: pooled.confidence }, truth, "semgrep");
    return (
      [
        ["all four rulesets", whole[set]!.semgrep],
        ["without what only p/nodejsscan reports", without],
      ] as const
    ).map(([rules, result]) => [set, rules, share(result.precision), share(result.recall)]);
  }),
};

// Express keeps runnable examples beside the library, and they count as production code.
tables["without-express"] = {
  head: ["Tool", "Precision, development, all projects", "Precision, without Express"],
  rows: (["sca", "semgrep"] as const).map((tool) => {
    const { pooled, truth } = data.development!;
    const rows = pooled.rows.filter((r) => r.project !== "express");
    return [
      TOOLS[tool],
      share(whole.development![tool].precision),
      share(score(rows, pooled, truth, tool).precision),
    ];
  }),
};

// Ids of a project under disclosure hold describe its weaknesses: they stay out of the output.
for (const scores of [whole, shared])
  for (const set of SETS)
    for (const result of Object.values(scores[set]!)) {
      result.missed = result.missed.filter((id) => !id.startsWith("openuserjs/"));
      result.unsupported = result.unsupported.filter((id) => !id.startsWith("openuserjs/"));
    }

const { image, rulesets } = data.development!.projects[0]!.semgrep;
const provenance = { tag: "eval-v1", image, rulesets };
await writeFile(
  here("./results/tables.json"),
  `${JSON.stringify({ provenance, tables, whole, shared }, null, 1)}\n`,
);
const markdown = Object.entries(tables).map(([name, { head, rows }]) =>
  [
    `## ${name}`,
    "",
    `| ${head.join(" | ")} |`,
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n"),
);
await writeFile(
  here("./results/tables.md"),
  `# Results\n\nGenerated by \`node benchmarks/tables.ts\`.\n\n${markdown.join("\n\n")}\n`,
);
console.log(markdown.slice(1).join("\n\n"));
