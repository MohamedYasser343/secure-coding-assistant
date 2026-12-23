# Secure Coding Assistant — Design

Date: 2026-12-23. Status: approved on 2026-12-23.
Brief: `CSC412-SoftwareSecurity-Project.pdf` (course CSC412, project root). The brief wins on any conflict.

## Intent

A secure coding assistant for JavaScript and TypeScript that is useful on real Node projects, not only on demo snippets, and that teaches: for every finding it shows how the data got there, how an attacker would abuse it, and how to fix it. It is also the CSC412 course project.

## Goals

1. Analyse JS/TS files and whole projects, including data flow across files.
2. Detect the eleven vulnerability types below, with few false positives on corrected code.
3. For each finding: name, severity, confidence, file and line, source-to-sink path, why it is dangerous, an example attack, and a secure replacement. Re-scanning fixed code shows the finding as resolved.
4. Web app with file/project upload, code editor, live checking while typing (course bonus), and an exportable report.
5. CLI that fails a CI job on serious findings.

## Non-goals

- Languages other than JS/TS (no C, so no buffer overflow).
- VS Code extension, accounts, a backend service, scan history on a server.
- Dependency (SCA) scanning, running or dynamically testing code.
- LLM-based detection or explanations. All detection and text are deterministic and work offline.
- Automatic code rewriting.
- Parity with CodeQL or commercial tools.

## Anti-goals (failure even if it "works")

- A UI over someone else's engine.
- Text/regex matching that still flags parameterised queries or other correct fixes.
- Demo samples pass while real projects produce noise or crash.
- The tool itself is exploitable by the code it analyses.

## Approaches considered

| Approach | Gain | Cost |
|---|---|---|
| **A. Own engine on the TypeScript Compiler API (chosen)** | Clear own contribution, one language end to end, runs in browser and Node, fast enough for live checking | More work; dynamic JS will cause missed findings |
| B. Semgrep CE with custom rules | Fastest to build | Cross-file taint is not in the free edition; weaker contribution |
| C. CodeQL | Strong cross-file analysis | Too heavy for live checking; licence restricts use on private code |

The owner chose A.

## Constraints

- Brief: at least ten vulnerability types; upload; language selection; file and line; severity Critical/High/Medium/Low; explanation and remediation; summary report; demo on at least ten vulnerable examples and their corrected versions; discussion of false positives and limitations; own contribution clearly shown.
- Deadline is not yet announced. Build in the order under "Delivery order" so there is always a demonstrable product.

## Architecture

TypeScript monorepo, three parts:

- `engine`: pure library, no DOM or Node APIs. Input: a set of virtual files. Output: findings. Both front ends use it.
- `web`: static app (React, Vite, Monaco). The engine runs in a Web Worker, so **source code never leaves the user's machine**. "Upload" means choosing files, a folder, or a zip in the browser.
- `cli`: `sca scan <dir> [--format text|json|html] [--fail-on critical|high|medium|low]`, non-zero exit when the threshold is met. Low-confidence findings are shown but do not fail the job.

### Engine

1. **Parse**: TypeScript 6.0.x, pinned (7.x, the current npm `latest`, does not offer the same in-process Compiler API). Language service over a virtual file system (JS, TS, JSX, TSX). Resolve relative imports and `tsconfig` path aliases. Identify libraries by import specifier, since `node_modules` is not available.
2. **Sources**: Express request data (`req.body/query/params/headers/cookies`), browser-controlled values (`location`, `document.URL`, `postMessage` data), process arguments.
3. **Taint tracking**: follow values through assignments, destructuring, concatenation, templates, spreads and calls. Across functions and files with per-function summaries (parameter to return, parameter to sink), with a bounded depth and cycle handling. Recognised sanitizers and validators clear taint only for the vulnerability types they actually protect against. Guards count too (builder's call recorded here): an early return or throw, or an `if` around the sink, using an allowlist, a resolved-path prefix check, or a `__proto__`/`constructor` key check, either inline or in a helper function. The engine is branch-aware from step 1. Unknown calls pass taint on, at low confidence. Local instances of a library (for example an exported `sequelize` object) are tracked across files.
4. **Rules**: declarative definitions (sources, sinks, sanitizers, severity, CWE, OWASP category, explanation, attack example, fix). Pattern rules that need no data flow share the same format.
5. **Findings**: rule, location, path steps, severity, confidence (high/medium/low), and a fingerprint that survives line shifts, used to mark findings resolved on re-scan.
6. **Suppression**: `// sca-ignore <rule-id>: <reason>`. Without a reason it has no effect. Suppressed findings are listed in the report.

A file that fails to parse or analyse is reported as skipped and the scan continues.

### Vulnerability types

| # | Type | CWE | Main sinks or patterns |
|---|---|---|---|
| 1 | SQL Injection | 89 | raw queries in `pg`, `mysql`, `mysql2`, Sequelize, Prisma unsafe raw, Knex raw |
| 2 | Cross-Site Scripting | 79 | `innerHTML`, `document.write`, `dangerouslySetInnerHTML`, Angular `bypassSecurityTrust*`, unescaped `res.send` |
| 3 | OS Command Injection | 78 | `child_process` exec family, `spawn` with `shell: true` |
| 4 | Code Injection | 94 | `eval`, `Function`, `vm`, string timers |
| 5 | Path Traversal | 22 | `fs` reads/writes, `res.sendFile`, `res.download` |
| 6 | SSRF | 918 | `fetch`, `axios`, `http.request`, `got` |
| 7 | Insecure Deserialization | 502 | `node-serialize`; `js-yaml` `load` below 4.0 (version read from `package.json`; if unknown, a low-confidence finding that says so, and nothing for safe loading forms) |
| 8 | Hardcoded Secrets | 798 | known key formats, secret-named variables with literal values, JWT secrets |
| 9 | Weak Cryptography | 327, 916, 338 | DES/ECB (327), fast hashes for passwords (916), `Math.random` for tokens (338) |
| 10 | Open Redirect | 601 | `res.redirect`, `location` assignment |
| 11 | Prototype Pollution | 1321 | unguarded recursive merge or dynamic key writes from user data |

The CWE is set per pattern, not only per type. Browser sources include Angular route parameters. Code held inside strings is not analysed.

"Improper input validation" from the brief is covered by these specific cases; the report says so. OWASP Top 10:2025 categories, checked against https://top10.owasp.org/ on 2026-12-23:

| Types | Category |
|---|---|
| SQL, XSS, command and code injection | A05 Injection |
| Path traversal, SSRF, open redirect | A01 Broken Access Control |
| Weak cryptography | A04 Cryptographic Failures |
| Hardcoded secrets | A07 Authentication Failures |
| Insecure deserialization | A08 Software or Data Integrity Failures |
| Prototype pollution (CWE-1321) | not mapped in any category; shown as such |

### Web app

- Choose language (JavaScript / TypeScript / auto), then upload files, folder or zip, or write in the editor.
- Editor underlines findings and re-checks shortly after typing stops.
- Findings list with filters by severity and type; a finding's detail view shows the path (clickable steps), explanation, attack example, and vulnerable versus secure code.
- After a re-scan, fixed findings appear as resolved. The baseline is the previous scan in the session, or an imported JSON report. A finding in a deleted, skipped or suppressed place is not shown as resolved. The CLI has no baseline.
- Export report as standalone HTML and JSON: counts by severity and type, every finding, suppressed and skipped items, and a limitations section.

### Safety of the tool

- Analysed code is never executed or imported.
- Zip limits on total size, file count and compression ratio; entry names are only virtual keys, never written to disk.
- `node_modules`, build output and minified files are skipped.
- All code and file names are escaped in the UI and the HTML report; the web app sets a strict content security policy.
- Detected secrets are masked in reports.

## Testing and evaluation

- Every type has at least one **vulnerable and corrected pair**; the vulnerable one must be found and the corrected one must produce no finding at any confidence. These are also the demo examples. Development is test-first.
- Extra cases for cross-file flows, sanitizers, suppression and broken input.
- Real projects: OWASP Juice Shop (TypeScript, Express, Angular) at a pinned commit, with findings triaged by hand into true and false positives. There is no target score: report precision, the known misses against the challenges in scope, and why. One or two cases modelled on real advisories, as suggested by the brief's SecurityKid Labs hint.
- Comparison: the same code run through Semgrep CE, with differences reported honestly.
- Speed target: re-check after an edit feels immediate (under about 500 ms on a mid-sized project). Measure it; report it.

## Delivery order

Each step ends with something demonstrable.

1. Engine core with single-file taint, SQL injection, CLI.
2. All eleven rules with their sample pairs.
3. Cross-file tracking.
4. Web app: upload, findings, detail view, report export.
5. Live editor checking.
6. Juice Shop evaluation, Semgrep comparison, technical report, presentation.

## Implementation decisions

### Module layout

pnpm workspaces. Dependencies point inwards: `web` and `cli` depend on `engine` and `report`; `report` depends on `engine` types only.

```
packages/
  engine/src/
    project/    virtual file system, tsconfig paths, language service
    taint/      branch-aware propagation, guards, function summaries
    rules/      one file per vulnerability type, plus the registry
    findings/   fingerprint, suppression, baseline comparison
    index.ts    analyze(files, options) -> ScanResult   (only public entry)
  report/       ScanResult -> JSON and standalone HTML
apps/
  cli/          reads disk, calls engine and report
  web/src/      worker/  editor/  findings/  upload/
fixtures/       <rule-id>/<case>/{vulnerable,fixed}/ (tests and demo)
benchmarks/     Juice Shop and Semgrep scripts and results
```

`project/` accepts changed files only, so live checking reuses the language service.

### Rule object shape

```ts
interface Rule {
  id: string;                       // "sql-injection"
  title: string;
  owasp: string | null;             // null: not mapped
  detect:
    | { kind: "taint"; sinks: SinkSpec[]; sanitizers: SanitizerSpec[]; guards: GuardKind[] }
    | { kind: "pattern"; match(node: ts.Node, ctx: RuleContext): PatternMatch[] };
  explain: { why: string; attack: string; fix: string; secureExample: string };
}

type SinkSpec = {
  cwe: number;
  severity: "critical" | "high" | "medium" | "low";
  when?: (ctx: SinkContext) => boolean | "unknown";   // e.g. shell: true, js-yaml version
} & (
  | { kind: "call"; callee: string; args: number[] }  // "pg:Pool.query"
  | { kind: "property-write"; property: string; object?: string }  // innerHTML, location
  | { kind: "jsx-attribute"; attribute: string }      // dangerouslySetInnerHTML
  | { kind: "computed-write" }                        // target[key] = value
);
```

Sources are shared by all taint rules. CWE and severity sit on the sink or pattern match, not on the rule. A helper that the shape cannot express is added to the engine, not hacked into one rule.

### UI look and styling

- IDE-like workspace, not a marketing page. Three panes: files and findings on the left, editor in the middle, finding detail on the right. Below 1000 px the panes become tabs.
- Dark by default with a light theme. Severity is shown by colour **and** text.
- Tailwind CSS 4 with colour tokens as CSS variables. System UI font; monospace for code. English interface.
- Empty state offers upload, paste, or "load a vulnerable example".

### Package manager and test tooling

Node 24, pnpm 11, TypeScript 6.0.3, Vite 8, React 19, Monaco, fflate (zip). Vitest for unit and fixture tests, Playwright for a few web flows, Biome for lint and format. GitHub Actions runs them if the project is put on GitHub.

### Limits and depth

Starting values, kept in one config file and revised after measuring on Juice Shop.

| Limit | Value |
|---|---|
| Zip size, compressed / uncompressed | 20 MB / 100 MB |
| Files per scan | 3,000 |
| Single file size | 1 MB |
| Compression ratio | 100:1 |
| Call depth for cross-file summaries | 6 |
| Path steps shown per finding | 30 |
| Full scan timeout | 120 s (web), none by default (CLI) |
| Delay after typing before re-check | 400 ms |

A file over a limit is listed as skipped with the reason. A zip over a limit is rejected. Reaching the depth limit drops confidence to low instead of dropping the flow.
