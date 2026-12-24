# Secure Coding Assistant, Plan 3: Evaluation and Delivery

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measured, reproducible results for the tool, and the course deliverables built from them: technical report, demonstration and presentation.

**Architecture:** `benchmarks/` fetches third-party projects at pinned commits, runs our CLI and Semgrep, pools the findings into triage sheets, and computes the tables. Ground truth is written and committed before any result is compared with it. The report and slides read the computed tables, so numbers are never typed by hand.

**Tech Stack:** Node 24 scripts in TypeScript, Semgrep CE from a pinned Docker image, Playwright (screenshots, recording), LibreOffice. Document libraries (`docx`, `pptxgenjs`) as root dev dependencies, exact versions.

**Spec:** `docs/superpowers/specs/2026-12-23-secure-coding-assistant-design.md`, "Testing and evaluation". The course brief `CSC412-SoftwareSecurity-Project.pdf` wins on any conflict.

## Global Constraints

- **Freeze.** All headline numbers come from the engine at tag `eval-v1`. A bug found while evaluating is not fixed inside this plan's numbers. If the owner wants it fixed, both results are reported, "frozen" and "after".
- **No new rules.** Eleven types are supported; the brief asks for ten.
- **Development set** (already scanned while the engine was being tuned): Juice Shop, NodeGoat, DVNA, Express, RealWorld. Every table and sentence about them says "after tuning".
- **Held-out set:** not scanned by our tool or Semgrep until the freeze and its ground truth are committed.
- Third-party code and Semgrep rules are never committed. Commit ground truth, triage sheets, summaries and scripts.
- Raw counts are printed beside every percentage. No recall figure without a ground-truth list behind it.
- The report names who did each triage and ground-truth step, including the AI assistant. Nothing is called "manual" or "hand-checked" unless a person did it.
- Report, slides and demo are in English. Secrets found in third-party code stay masked.

## Review Focus

1. A project fetched at a moved branch: the fetch script fails unless the checked-out SHA equals the pinned one (Task 1).
2. A file Semgrep skipped by its own ignore list counted as a Semgrep miss: comparison uses only files both scanned (Task 6).
3. One vulnerability reported at two lines counted twice: matching is per vulnerability id (Task 3).
4. An unfinished triage sheet producing a table: scoring fails on any blank verdict (Task 3).
5. A number in the report that no result file contains: the build checks it (Task 8).

## File Structure

```
benchmarks/
  projects.json            name, repo, sha, set: "development" | "held-out", kind
  fetch.ts run.ts          clone at sha; run sca and Semgrep, write results/
  score.ts                 pool, match, triage, tables
  ground-truth/<name>.json triage/<name>.csv
  advisories/              cases.json, results.md
  results/                 *.json from the tools, tables.md, tables.json
  test/score.test.ts
docs/report/               report.md, figures/, build.ts
docs/slides/build.ts       demo/script.md, demo/record.spec.ts
docs/delivery/             report.docx, report.pdf, slides.pptx (built)
```

`benchmarks/.cache/` (clones, Semgrep rules) is ignored by git.

---

### Task 1: Freeze and fetch

**Files:** Create `benchmarks/{projects.json,fetch.ts}`; modify `.gitignore`, `tsconfig.json`, `vitest.config.ts` (include `benchmarks/test`).

**Interfaces — Produces:**

```ts
interface BenchProject { name: string; repo: string; sha: string; set: "development" | "held-out"; kind: "vulnerable-by-design" | "application" | "library" }
fetchProject(p: BenchProject): Promise<string>   // benchmarks/.cache/<name>, throws if HEAD != p.sha
```

**Decisions:** Development SHAs are the ones already used: Juice Shop `2ce4a9b3`, NodeGoat `c5cb68a7`, DVNA `9ba473ad`, Express `43fca52d`, RealWorld `30b68e1e` (store all 40 characters). Held-out: `snyk-labs/nodejs-goof`, `snoopysecurity/dvws-node`, and one maintained application that is not vulnerable by design. Choose it from GitHub metadata only: Express and TypeScript or JavaScript, at least 500 stars, a commit in 2026, 50–500 source files, a licence that allows study. Record the query and why it was chosen.

- [ ] **Step 1:** `git tag -a eval-v1 -m "engine frozen for evaluation" <main HEAD>`; push the tag.
- [ ] **Step 2:** Write `projects.json` and `fetch.ts`; `node benchmarks/fetch.ts` clones all eight. A wrong SHA in a temporary entry must make it exit non-zero.
- [ ] **Step 3:** Commit `test(bench): pinned evaluation projects`.

### Task 2: Ground truth, before any comparison

**Files:** Create `benchmarks/ground-truth/{juice-shop,nodegoat,dvna,nodejs-goof,dvws-node,<app>}.json`.

**Interfaces — Produces:**

```ts
interface Vulnerability { id: string; type: RuleId | "unsupported"; cwe: number; locations: { file: string; line: number }[]; source: string }  // where this entry comes from
```

**Decisions:** Sources are each project's own material (`challenges.yml`, `vuln-code-snippet vuln-line` markers, tutorial pages, README) plus reading its routes. `locations` lists every acceptable line: sink, validator and marker. A supported type the tool would miss stays in the list, including SSRF through `needle` and stored XSS. NoSQL, XXE and other unsupported types use `"unsupported"` and are reported apart. No list for Express or RealWorld (precision only). Do not open `results/` or run either tool on a held-out project while writing.

- [ ] **Step 1:** Write the six lists. For Juice Shop include at least the in-scope marked lines: `routes/login.ts:34`, `routes/search.ts:23`, `frontend/src/app/search-result/search-result.component.ts:113` and `:146`, `lib/insecurity.ts:136`, `models/user.ts:73`, then the rest from `challenges.yml`.
- [ ] **Step 2:** Every `file:line` exists in the fetched clone (checked by a script loop).
- [ ] **Step 3:** Commit `test(bench): ground truth`. The commit date is the evidence it came first for the held-out set.

### Task 3: Scoring

**Files:** Create `benchmarks/score.ts`, `benchmarks/test/score.test.ts`.

**Interfaces — Produces:**

```ts
interface Hit { tool: "sca" | "semgrep"; project: string; type: RuleId | "unsupported"; file: string; line: number; confidence?: Confidence }
interface Row { key: string; project: string; type: string; file: string; line: number; area: "production" | "test" | "vendored" | "codefix"; verdict: "" | "tp" | "fp"; matches: string; by: string; note: string }
pool(hits: Hit[]): { rows: Row[]; tools: Map<string, Set<Hit["tool"]>> }  // the sheet never shows the tool
score(rows, tools, truth): { precision: Count; recall: Count; byType; byConfidence; byArea }
interface Count { ok: number; of: number }
```

**Decisions:** One row per sink (`type` + `file` + `line`), rows sorted by file and line. **TP:** attacker-controlled data can reach the sink in a way that causes the harm the type names, or, for pattern types, the secret or weak primitive is real and used for security. Otherwise **FP**; a correct data flow in test code is still TP, separated by `area`. `matches` is a ground-truth id or blank; a vulnerability is found if any TP row matches it. Precision counts rows; recall counts ground-truth entries of supported types. The headline table is production code only, with the other areas beside it.

- [ ] **Step 1:** Tests:

```ts
it("counts a vulnerability reported at two lines once", ...)          // recall 1 of 1
it("leaves unsupported types out of recall and lists them", ...)
it("refuses a sheet with a blank verdict or a blank `by`", ...)       // throws, names the row
it("keeps test, vendored and codefix rows out of the production figures", ...)
it("does not put the tool name in the sheet", ...)
```

- [ ] **Step 2:** `pnpm vitest run benchmarks` → FAIL, implement, → PASS. Commit `test(bench): scoring`.

### Task 4: Development-set results

**Files:** Create `benchmarks/run.ts` (our tool), `triage/*.csv` for the five projects.

- [ ] **Step 1:** `run.ts` runs the CLI **from tag `eval-v1`** (`git worktree`, built once) with `--format json`, writes `results/sca/<name>.json` with the tag, SHA, duration and skipped files.
- [ ] **Step 2:** `score.ts pool` writes the sheets. Triage every row, reading the code for each; `by` says who.
- [ ] **Step 3:** Commit `test(bench): development-set results`.

### Task 5: Held-out results

- [ ] **Step 1:** Check `git log` shows Task 2's commit; then `node benchmarks/run.ts --set held-out`.
- [ ] **Step 2:** Triage as in Task 4. Do not edit ground truth for an entry the tool missed. An entry that was wrong or absent is added in its own commit with the reason, and the report counts such additions.
- [ ] **Step 3:** Commit `test(bench): held-out results`.

### Task 6: Semgrep comparison

**Files:** Modify `benchmarks/run.ts`, `score.ts`; create `results/semgrep/`.

**Decisions:** Image `semgrep/semgrep:<exact version>` recorded by digest; rulesets `p/javascript`, `p/typescript`, `p/nodejsscan`, `p/secrets`, saved under `.cache/` if the registry allows it, with date and SHA-256 recorded; `--metrics off`, project mounted read-only, network off when the rules are local. Semgrep findings are mapped to our types by CWE; others are counted as "outside our types". Compare only files both tools scanned. Both tools' rows go into the same sheet and are triaged by the same rules. State in the report: Community Edition only analyses within one function and file (cite `docs.semgrep.dev/semgrep-pro-vs-oss`); our fixtures are not used in the comparison because they favour our tool. Their rules licence limits use to internal purposes and says nothing about coursework: tell the owner, publish no rule text.

- [ ] **Step 1:** Test: CWE mapping and the both-scanned filter.
- [ ] **Step 2:** Run all projects, triage the new rows, rebuild the tables.
- [ ] **Step 3:** Check the statements about CodeQL (licence on private code), SonarQube and Snyk Code against each vendor's documentation; record URL and date in `docs/report/sources.md`. Drop any claim that cannot be confirmed.
- [ ] **Step 4:** Commit `test(bench): semgrep comparison`.

### Task 7: Advisory cases

**Files:** Create `benchmarks/advisories/{cases.json,run.ts,results.md}`.

**Decisions:** Three cases from the GitHub Advisory Database (npm), chosen **before** running: a public fix commit, a type we support, an application or server rather than a library (a library's parameters are not sources), and three different types. Run the vulnerable and the fixed commit. A case counts as detected only if the vulnerable version reports it and the fixed version does not. Misses are reported with the reason.

- [ ] **Step 1:** Record the three cases with advisory URL and both SHAs; commit before running.
- [ ] **Step 2:** Run, write `results.md`, commit `test(bench): advisory cases`.

### Task 8: Technical report

**Files:** Create `docs/report/{report.md,build.ts,figures/}`; outputs in `docs/delivery/`.

**Decisions:** Sections: 1 Problem and scope · 2 Similar tools and our contribution · 3 Architecture (diagram) · 4 Design decisions · 5 Detection techniques (virtual program, taint, guards, summaries, pattern rules, focused scan) · 6 Supported vulnerabilities (table: rule, CWE, OWASP 2025, sinks; "improper input validation" and buffer overflow explained) · 7 Web app and CLI · 8 Testing · 9 Evaluation method · 10 Results · 11 False positives, misses and limitations · 12 Safety of the tool · 13 Future work · References. Name, ID, university and instructor fields are placeholders until the owner gives them. `build.ts` makes DOCX, then PDF with LibreOffice; tables are inserted from `results/tables.json`, and screenshots are taken by Playwright from the production build.

- [ ] **Step 1:** `build.ts` with a check that fails on an unfilled `{{table:…}}` marker or a percentage in `report.md` outside one.
- [ ] **Step 2:** Write the report. Every claim about our tool points to code, a test or a result file.
- [ ] **Step 3:** Build; read every page of the PDF as images; fix layout.
- [ ] **Step 4:** Add a table mapping each rubric row to the section and demo step that answer it (`docs/delivery/rubric.md`). Commit `docs: technical report`.

### Task 9: Demo and presentation

**Files:** Create `docs/delivery/demo/{script.md,record.spec.ts}`, `docs/slides/build.ts`.

**Decisions:** The demo covers all eleven types with the built-in examples, each: scan → path and explanation → fixed version → Resolved. Then live typing (bonus), one folder upload of a multi-file project, export, one CLI run with `--fail-on`. The script gives what to say and the expected screen at each step, and a fallback if a step fails. Slides: at most 12, from the same result tables: problem, demo plan, architecture, how detection works, what is ours, results, comparison, limits.

- [ ] **Step 1:** `record.spec.ts` plays the script on the production build and saves a video; it fails if any expected finding or Resolved state is absent.
- [ ] **Step 2:** Build the PPTX; render to images and check each slide.
- [ ] **Step 3:** `pnpm test && pnpm typecheck && pnpm lint && pnpm build && pnpm --filter @sca/web e2e` pass. Commit `docs: demo and presentation`.

---

## Needed from the owner (none blocks starting)

Names and IDs for the title page; any report or slide template; the course's rule on declaring AI assistance; whether a team member will check a sample of the triage sheets (if so, the report says so).

## Not in this plan

New rules (NoSQL, XXE, `needle`), following `(await import()).f()`, hosting the web app, a VS Code extension.
