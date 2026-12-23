# Secure Coding Assistant, Plan 1: Engine, Report and CLI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `sca scan <dir>` finds the eleven vulnerability types in JS/TS projects, including across files, and reports them as text, JSON or HTML.

**Architecture:** A pure TypeScript `engine` builds a virtual TypeScript program, walks each function with a branch-aware taint interpreter, and applies declarative rules. `report` turns a `ScanResult` into JSON or HTML. `cli` does disk access only.

**Tech Stack:** Node 24, pnpm 11, TypeScript 6.0.3 (exact pin), Vitest, Vite, Biome.

**Spec:** `docs/superpowers/specs/2026-12-23-secure-coding-assistant-design.md`. Read it with this plan.

## Global Constraints

- `typescript` is pinned to `6.0.3` exactly. Never 7.x.
- `packages/engine` uses no DOM or Node APIs. `report` imports only engine types and pure helpers.
- Analysed code is never executed or imported.
- Detection is deterministic and offline: no network, no LLM.
- Every `vulnerable` fixture yields its rule; every `fixed` fixture yields **no finding at any confidence**.
- A file that fails to parse or analyse goes to `skipped`; the scan continues.
- Detected secrets are masked in every output.
- Limits: 3,000 files, 1 MB per file, call depth 6, 30 path steps. Reaching depth lowers confidence to `low`; it does not drop the flow.
- Code, messages and reports are in English.
- Tests first. One commit per task.

## Review Focus

1. An HTML escaper on a value used in SQL: still reported (Task 4).
2. A guard that only logs and does not leave: still reported (Task 4).
3. A tainted variable reassigned to a constant: not reported (Task 3).
4. `startsWith(root)` without `path.resolve` or without the separator: still reported (Task 8).
5. A CommonJS JavaScript project with mutually recursive functions across files: found, and the scan terminates (Task 11).

## File Structure

```
package.json, pnpm-workspace.yaml, tsconfig.base.json, biome.json, vitest.config.ts
packages/engine/src/
  index.ts                analyze(), public types re-export
  types.ts                public types
  config.ts               DEFAULT_LIMITS
  project/virtual.ts      file system, ts.Program, skip rules
  project/origin.ts       which library a value came from
  taint/flow.ts           Flow, State, join
  taint/interpret.ts      statement and expression walk
  taint/sources.ts        source recognition
  taint/guards.ts         guard recognition
  taint/summaries.ts      per-function summaries (Task 11)
  rules/types.ts, rules/registry.ts, rules/<rule-id>.ts
  findings/fingerprint.ts, findings/suppress.ts, findings/baseline.ts
packages/report/src/      json.ts, html.ts
apps/cli/src/             main.ts, read-files.ts
spikes/worker/            throwaway check from Task 1
fixtures/<rule-id>/<case>/{vulnerable,fixed}/
```

---

### Task 1: Workspace and browser check

**Files:** Create root config files, the three package skeletons, `spikes/worker/{index.html,main.ts,worker.ts}`, `.gitignore`.

**Interfaces — Produces:** scripts `pnpm test`, `pnpm typecheck`, `pnpm lint`; packages `@sca/engine`, `@sca/report`, `@sca/cli`.

- [ ] **Step 1:** `git init`; create the workspace with the pinned versions from the spec; ignore `node_modules`, `dist`.
- [ ] **Step 2:** Spike: a Web Worker that imports `typescript`, creates a program with `noLib: true` over an in-memory host for `a.ts` (`export const x = 1`) and `b.ts` (`import {x} from './a'; x;`), and posts whether `x` in `b.ts` resolves to the declaration in `a.ts`.
- [ ] **Step 3:** `pnpm vite build spikes/worker` then `pnpm vite preview`, open the page. Expected: `resolved: true`, no console errors. **If it fails, stop and report; the design depends on it.**
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm lint` all exit 0.
- [ ] **Step 5:** Commit `chore: workspace and worker spike`.

### Task 2: Public types and virtual project

**Files:** Create `engine/src/{types.ts,config.ts,index.ts,project/virtual.ts}`; test `engine/test/project.test.ts`.

**Interfaces — Produces:**

```ts
export type RuleId = "sql-injection" | "xss" | "command-injection" | "code-injection"
  | "path-traversal" | "ssrf" | "insecure-deserialization" | "hardcoded-secret"
  | "weak-crypto" | "open-redirect" | "prototype-pollution";
export type Severity = "critical" | "high" | "medium" | "low";
export type Confidence = "high" | "medium" | "low";
export interface SourceFile { path: string; content: string }   // "/"-separated, relative
export interface PathStep { file: string; line: number; column: number; text: string }
export interface Explain { why: string; attack: string; fix: string; secureExample: string }
export interface Finding {
  ruleId: RuleId; title: string; severity: Severity; confidence: Confidence;
  cwe: number; owasp: string | null;
  file: string; line: number; column: number; endLine: number; endColumn: number;
  path: PathStep[]; explain: Explain; note?: string; fingerprint: string;
}
export interface SkippedFile { file: string; reason: string }
export interface ScanResult {
  version: 1; findings: Finding[]; suppressed: (Finding & { reason: string })[];
  skipped: SkippedFile[]; scannedFiles: string[]; durationMs: number;
}
export interface AnalyzeOptions {
  language?: "javascript" | "typescript" | "auto";   // default "auto"
  limits?: Partial<Limits>; timeoutMs?: number;
}
export interface Limits { maxFiles: number; maxFileBytes: number; callDepth: number; maxPathSteps: number }
export function analyze(files: SourceFile[], options?: AnalyzeOptions): ScanResult;
// internal
export function createProject(files: SourceFile[], limits: Limits):
  { program: ts.Program; checker: ts.TypeChecker; sources: ts.SourceFile[]; skipped: SkippedFile[] };
```

Compiler options: `allowJs`, `jsx: preserve`, `noLib: true`, `types: []`, bundler resolution, `paths`/`baseUrl` from a `tsconfig.json` in the input. `package.json` and `tsconfig.json` are read as data, not analysed. A name with no declaration in the input files is a global.

- [ ] **Step 1:** Tests:

```ts
it("skips dependencies, build output, minified, oversized, unparsable", () => {
  const r = analyze([f("node_modules/x.js","1"), f("dist/a.js","1"), f("a.min.js","1"),
    f("big.ts","x".repeat(1_048_577)), f("bad.ts","const = ;"), f("ok.ts","export const a = 1")]);
  expect(r.scannedFiles).toEqual(["ok.ts"]);
  expect(r.skipped.map(s => s.file).sort()).toEqual(["a.min.js","bad.ts","big.ts","dist/a.js","node_modules/x.js"]);
});
it("honours language selection", ...)   // language "javascript" scans a.js and lists b.ts as skipped
it("resolves tsconfig path aliases", ...) // "@/db" resolves to src/db.ts
```

- [ ] **Step 2:** `pnpm vitest run engine/test/project.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Unparsable means the source file has syntax diagnostics. Binary content (a NUL byte) is skipped.
- [ ] **Step 4:** Tests pass. Commit `feat(engine): virtual project`.

### Task 3: Taint core and SQL injection for `pg`

**Files:** Create `project/origin.ts`, `taint/{flow,interpret,sources}.ts`, `rules/{types,registry,sql-injection}.ts`, `findings/fingerprint.ts`, `fixtures/sql-injection/express-pg/`, `engine/test/fixtures.test.ts`, `engine/test/taint.test.ts`.

**Interfaces — Produces:**

```ts
originOf(node: ts.Expression, checker): string | undefined   // "pg:Pool", "express:Router"
interface Flow { source: { kind: "external" } | { kind: "param"; index: number; path: string[] };
  cleared: ReadonlySet<RuleId>; confidence: Confidence; steps: PathStep[] }
type State = Map<string /* symbol id + property path */, Flow[]>;
join(a: State, b: State): State          // union, dedup by source+cleared, max 8 per key
analyzeFunction(fn: ts.SignatureDeclaration | ts.SourceFile, ctx): void   // emits findings
// Rule and SinkSpec exactly as in the spec, "Rule object shape"
fingerprint(ruleId, file, enclosingName, sinkText, occurrence): string   // FNV-1a hex
```

**Decisions:**
- Callee key is `<module>:<chain>`; `new` and calls collapse (`new Pool().query` → `pg:Pool.query`); a leading `default.` is dropped; `node:` prefix is stripped; `fs/promises` is `fs`. Globals are `global:<chain>`, only when not declared in the input.
- `originOf` follows variables, imports, `require`, re-exports and object properties (`models.sequelize`).
- Express sources: `body|query|params|headers|cookies` on the first parameter of a handler passed to `get|post|put|patch|delete|use|all` of an express app or router, or of a parameter typed `Request` imported from `express` (confidence `high`); on a parameter merely named `req` or `request` (`medium`).
- Also sources: `process.argv`; `location.*`, `document.URL`, `document.cookie`; `event.data` in a `message` listener.
- A rule sees a flow only if its id is not in `cleared`. Finding confidence is the lowest along the flow.
- Propagation keeps confidence through: assignment, destructuring, spread, `+`, templates, ternary, `await`, `String()`, string methods `concat|trim|toLowerCase|toUpperCase|slice|substring|split|join|toString`, `path.join|resolve|normalize`, and the element parameter of `map|forEach|filter|reduce|then`. Any other call returns its arguments' and receiver's flows at `low`.
- Branches (`if`, `switch`, `?:`, `&&`, `||`, `try`) are analysed separately then joined. A branch ending in `return`, `throw`, `break`, `continue` or `process.exit` does not join. Loops repeat until the state stops changing, at most 5 times. Assignment replaces the variable's flows.

- [ ] **Step 1:** Fixture `express-pg`: vulnerable is `pool.query(\`SELECT * FROM users WHERE email='${req.body.email}'\`)` in a POST handler; fixed is `pool.query("SELECT * FROM users WHERE email=$1", [req.body.email])`.
- [ ] **Step 2:** The harness, used by all later rule tasks:

```ts
for (const { ruleId, name, vulnerable, fixed } of loadFixtures()) {
  it(`${ruleId}/${name} vulnerable`, () => expect(analyze(vulnerable).findings.map(f => f.ruleId)).toContain(ruleId));
  it(`${ruleId}/${name} fixed`, () => expect(analyze(fixed).findings).toEqual([]));
}
```

- [ ] **Step 3:** `taint.test.ts` asserts: the vulnerable case is `critical`, CWE 89, confidence `high`, and `path` starts at `req.body.email` and ends at the `query` line; `let q = req.query.a; q = "x"; pool.query(q)` gives none; a value passed through `mystery(x)` is `low`; taint set in one branch of `if` reaches a later sink; a shadowing local `const location = {}` is not a source; two identical sinks get different fingerprints.
- [ ] **Step 4:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 5:** Commit `feat(engine): taint core and sql injection`.

### Task 4: Guards and sanitizers

**Files:** Create `taint/guards.ts`, fixtures `sql-injection/{allowlist,number-cast}/`; test `engine/test/guards.test.ts`.

**Interfaces — Produces:** `guardEffect(condition: ts.Expression, ctx): { whenTrue: Clear[]; whenFalse: Clear[] }` where `Clear = { key: string; rules: RuleId[] | "all" }`. `GuardKind = "allowlist" | "regex" | "path-prefix" | "url-host" | "relative-url" | "proto-key"`.

**Decisions:** `Number|parseInt|parseFloat|Boolean` clear all. `allowlist`: `LIST.includes(x)`, `SET.has(x)`, `Object.hasOwn(MAP, x)`, `x === "literal"`, where the collection is a constant in the input; clears all. `regex`: `.test(x)` with a pattern anchored `^...$` containing no unescaped `.` and no `|`; clears all. `typeof` checks clear nothing. Clears apply only on the path where the check held, including after an early exit. The other guard kinds are added by the tasks that need them. Library escapers clear only their own rule, listed in that rule's `sanitizers`.

- [ ] **Step 1:** Tests, each over an express handler with `x = req.query.x` ending in `pool.query(x)`:

| Code before the sink | Findings |
|---|---|
| `if (!ALLOWED.includes(x)) return res.sendStatus(400);` | 0 |
| sink inside `if (/^[a-z0-9_]+$/i.test(x)) { ... }` | 0 |
| `if (!ALLOWED.includes(x)) console.log("bad");` | 1 |
| `if (typeof x !== "string") return;` | 1 |
| `x = escapeHtml(x)` imported from `escape-html` | 1 |
| `if (!/.*/.test(x)) return;` | 1 |

- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS, fixtures included.
- [ ] **Step 3:** Commit `feat(engine): guards and sanitizers`.

### Task 5: CLI

**Files:** Create `apps/cli/src/{main.ts,read-files.ts}`, `report/src/json.ts`; test `apps/cli/test/cli.test.ts`.

**Interfaces — Produces:** `toJson(r: ScanResult): string`, `parseJson(s: string): ScanResult` (throws `Error("not a scan report")`). Command `sca scan <dir> [--format text|json] [--fail-on critical|high|medium|low]`. Exit 0 clean, 1 threshold met, 2 usage or read error. `--fail-on` defaults to `high`. Low-confidence findings never fail. No time limit. Symlinks are not followed.

- [ ] **Step 1:** Tests run the built CLI on temp copies of the `express-pg` fixture: vulnerable → exit 1 and stdout contains `sql-injection` and `:<line>`; fixed → exit 0; missing directory → exit 2; `--fail-on critical` with only a low-confidence finding → exit 0; `--format json` output round-trips through `parseJson`.
- [ ] **Step 2:** Run → FAIL. Implement with `node:util` `parseArgs`. Run → PASS.
- [ ] **Step 3:** Commit `feat(cli): scan command`.

### Task 6: Injection rules (SQL libraries, command, code)

**Files:** Modify `rules/sql-injection.ts`; create `rules/{command-injection,code-injection}.ts` and fixtures.

**Decisions** (all `critical`):
- SQL (89): `.query` / `.execute` on `pg` Pool/Client and `mysql`/`mysql2` connections and pools; `sequelize:Sequelize.query`; Prisma `$queryRawUnsafe`, `$executeRawUnsafe`; `knex` `raw`. Only the SQL text argument is dangerous.
- Command (78): `child_process` `exec`, `execSync`; `spawn`, `spawnSync`, `execFile`, `execFileSync` only with `shell: true`.
- Code (94): `global:eval`, `global:Function`, `vm` `runInContext|runInNewContext|runInThisContext|Script`, `setTimeout|setInterval` with a string argument.

- [ ] **Step 1:** Fixtures (vulnerable → fixed): `sequelize` (template → `replacements`); `mysql2`; `prisma` (`$queryRawUnsafe` → tagged `$queryRaw`); `command-injection/exec` (`exec("ping " + host)` → `execFile("ping", [host])`); `code-injection/eval` (`eval(req.body.expr)` → `JSON.parse(req.body.expr)`).
- [ ] **Step 2:** Test also that `setTimeout(() => run(x), 10)` and a local `function eval(){}` give none.
- [ ] **Step 3:** Run → FAIL, implement, → PASS. Commit `feat(rules): injection family`.

### Task 7: XSS and open redirect

**Files:** Create `rules/{xss,open-redirect}.ts`; extend `sources.ts`, `guards.ts`; fixtures.

**Decisions:**
- XSS (79, high): `innerHTML`/`outerHTML` writes, `insertAdjacentHTML` arg 1, `document.write`, JSX `dangerouslySetInnerHTML` (`__html`), Angular `DomSanitizer.bypassSecurityTrust*`, `res.send` of a string built from a source (not objects or `res.json`). Sanitizers: `dompurify` `sanitize`, `escape-html`, `he.encode`.
- New sources: Angular `ActivatedRoute` `snapshot.queryParams|params|queryParamMap.get`, and the parameter of `queryParams|params` `subscribe`.
- Open redirect (601, medium): `res.redirect`, writes to `location` / `location.href`, `location.assign|replace`. Guards: `url-host` (`LIST.includes(new URL(x).hostname|host)`), `relative-url` (`x.startsWith("/") && !x.startsWith("//")`).

- [ ] **Step 1:** Fixtures: `xss/inner-html` (→ `textContent`), `xss/react` (→ DOMPurify), `xss/angular`, `xss/express-send` (→ `escapeHtml`), `open-redirect/express` (→ host allowlist), `open-redirect/relative`.
- [ ] **Step 2:** Also test: `res.send({ q: req.query.q })` gives none; `startsWith("/")` alone still reports redirect.
- [ ] **Step 3:** Run → FAIL, implement, → PASS. Commit `feat(rules): xss and open redirect`.

### Task 8: Path traversal and SSRF

**Files:** Create `rules/{path-traversal,ssrf}.ts`; extend `guards.ts`; fixtures.

**Decisions:**
- Path (22, high): path argument of `fs` `readFile|writeFile|appendFile|unlink|readdir|createReadStream|createWriteStream` and `Sync` forms; `res.sendFile` (not when `root` is set), `res.download`. `path.basename` clears. `path-prefix`: after `path.resolve`, either `p.startsWith(root + path.sep)` or a `path.relative(root, p).startsWith("..")` exit.
- SSRF (918, high): URL argument of `global:fetch`, `axios` and its methods, `http|https` `request|get`, `got`. Guard `url-host`. Taint only in the path or query of a string starting with a constant `https://host/` gives none.

- [ ] **Step 1:** Fixtures: `path-traversal/read-file` (→ resolve plus prefix check), `path-traversal/send-file` (→ `basename`), `ssrf/fetch` (→ host allowlist), `ssrf/axios`.
- [ ] **Step 2:** Also test these still report: `p.startsWith(ROOT)` with `p = path.join(...)` or `resolve` but no separator. `fetch("https://api.test/u/" + id)` gives none.
- [ ] **Step 3:** Run → FAIL, implement, → PASS. Commit `feat(rules): path traversal and ssrf`.

### Task 9: Prototype pollution and deserialization

**Files:** Create `rules/{prototype-pollution,insecure-deserialization}.ts`; extend `guards.ts`; fixtures.

**Decisions:**
- Pollution (1321, high, `owasp: null`): `t[a][b] = v` with tainted `a` and `b`; or a recursive function that writes `target[k] = source[k]` for keys of `source` and is called with tainted `source`. `proto-key` guard requires both `__proto__` and `constructor` to be rejected. `Object.create(null)` and `Map` targets are safe.
- Deserialization (502, critical): `node-serialize` `unserialize`; `js-yaml` `load` when `package.json` gives a range below 4.0 and no safe schema. Version unknown: `low` confidence with `note: "js-yaml version unknown; load() is unsafe below 4.0"`. `safeLoad` and `load` with `JSON_SCHEMA` or `FAILSAFE_SCHEMA` give none.

- [ ] **Step 1:** Fixtures: `prototype-pollution/nested-write`, `prototype-pollution/merge` (a self-recursive merge, single file), `insecure-deserialization/node-serialize` (→ `JSON.parse`), `insecure-deserialization/js-yaml` (`package.json` with `^3.14.0` → `safeLoad`).
- [ ] **Step 2:** Also test: rejecting only `__proto__` still reports; `^4.1.0` gives none; no `package.json` gives one `low` finding with the note.
- [ ] **Step 3:** Run → FAIL, implement, → PASS. Commit `feat(rules): pollution and deserialization`.

### Task 10: Secrets and weak cryptography

**Files:** Create `rules/{hardcoded-secret,weak-crypto}.ts`; fixtures.

**Decisions** (pattern rules; `mask(s)` returns the first 4 characters plus `****`, and the raw value appears nowhere in the finding):
- Secret (798, high): AWS `AKIA[0-9A-Z]{16}`, GitHub `gh[pousr]_[A-Za-z0-9]{36,}`, Stripe `sk_live_[A-Za-z0-9]{16,}`, PEM private key header (confidence `high`); a literal of 8+ characters assigned to a name matching `password|passwd|secret|token|api[_-]?key` (`medium`); a literal key in `jsonwebtoken` `sign|verify` or `express-session` `secret` (`high`). Ignore empty values, placeholders (`changeme`, `your-...`, `<...>`, `xxx`), `process.env`, and files under `test`, `__tests__` or `*.test.*` for the name heuristic only.
- Weak crypto (medium): DES or `-ecb` in `createCipheriv` (327); `createHash("md5"|"sha1")` on a value whose name matches `password` (916); `Math.random` flowing into a name matching `token|secret|password|session|otp|nonce` (338).

- [ ] **Step 1:** Fixtures: `hardcoded-secret/jwt`, `hardcoded-secret/api-key` (→ `process.env`), `weak-crypto/ecb` (→ `aes-256-gcm`), `weak-crypto/password-md5` (→ `scrypt`), `weak-crypto/random-token` (→ `randomBytes`).
- [ ] **Step 2:** Also test: `JSON.stringify(result)` never contains the fixture secret; `createHash("md5")` over file content and `Math.random` for a colour give none.
- [ ] **Step 3:** Run → FAIL, implement, → PASS. Commit `feat(rules): secrets and weak crypto`.

### Task 11: Flows across functions and files

**Files:** Create `taint/summaries.ts`; modify `interpret.ts`, `guards.ts`; fixtures `*/cross-file/`; test `engine/test/cross-file.test.ts`.

**Interfaces — Produces:**

```ts
interface Summary {
  sinks: { param: number; path: string[]; ruleId: RuleId; sink: SinkSpec; steps: PathStep[] }[];
  returns: Flow[];                       // source is a parameter or external
  guards: { param: number; rules: RuleId[] | "all"; holdsWhen: "true" | "no-throw" }[];
}
summarize(fn: ts.SignatureDeclaration, ctx, depth: number): Summary
```

**Decisions:** Summaries are computed on demand and memoised. A function already being computed returns an empty summary for that inner call; repeat the outer one until it stops changing, at most 3 times. Calls resolved to input files use summaries, including class methods on known instances and functions passed by name as handlers. Beyond depth 6, treat the call as unknown (`low`). Findings are reported at the sink's file and line, with a path spanning files, once per source and sink.

- [ ] **Step 1:** Tests: route file → `userService.find(req.query.id)` → `db.js` query is found with `path` covering both files; the same with CommonJS `require`/`module.exports`; a helper `isAllowed(x)` used as an early-return guard gives none; a helper that returns a constant gives none; mutually recursive `a`/`b` across two files terminates within the test timeout and finds the sink; an exported `sequelize` instance used from another file is matched; an 8-deep chain gives one `low` finding.
- [ ] **Step 2:** Run → FAIL. Implement. Run → all tests and all fixtures PASS.
- [ ] **Step 3:** Commit `feat(engine): interprocedural taint`.

### Task 12: Suppression and baseline

**Files:** Create `findings/{suppress,baseline}.ts`; test `engine/test/findings.test.ts`.

**Interfaces — Produces:** `resolvedSince(current: ScanResult, baseline: ScanResult): Finding[]`, exported from `@sca/engine`.

**Decisions:** `// sca-ignore <rule-id>: <reason>` applies to the sink on the same or next line. Resolved means a baseline fingerprint that is in neither `findings` nor `suppressed`, in a file that is still in `scannedFiles`.

- [ ] **Step 1:** Tests: with reason → moved to `suppressed` with that reason; without reason, or wrong rule id → stays; inserting blank lines above keeps the fingerprint; fixing the code → in `resolvedSince`; deleting, skipping or suppressing it → not.
- [ ] **Step 2:** Run → FAIL, implement, → PASS. Commit `feat(engine): suppression and baseline`.

### Task 13: HTML report and explanations

**Files:** Create `report/src/html.ts`; review `explain` in every rule; modify `cli/src/main.ts` (`--format html`); test `report/test/html.test.ts`.

**Interfaces — Produces:** `toHtml(r: ScanResult): string`, one standalone file with no scripts and no external requests.

Sections: counts by severity and type; findings by severity with path, why, attack, fix and secure example; suppressed; skipped; limitations. Limitations text: "Static analysis only; code is not run. Dynamic JavaScript (computed calls, reflection, code held in strings) can be missed. Libraries without rules are not modelled. A clean report does not prove the code is secure."

- [ ] **Step 1:** Tests: a file named `<img src=x onerror=alert(1)>.ts` and a path step containing `</script><script>` appear only escaped; output has no `<script`; every rule has four non-empty `explain` fields; no secret appears; counts match the findings.
- [ ] **Step 2:** Run → FAIL, implement, → PASS.
- [ ] **Step 3:** `pnpm test && pnpm typecheck && pnpm lint && pnpm build` exit 0; run `sca scan fixtures --format html` and open the result.
- [ ] **Step 4:** Commit `feat(report): html report`.

---

## Later plans

Written after Plan 1, because both depend on the engine interface as actually built.

**Plan 2, web app:** React, Vite, Monaco, engine in a Web Worker; upload of files, folder and zip; three-pane UI from the spec; report export and import; resolved findings; live checking at 400 ms. Must include: zip limits enforced on bytes actually decompressed, not sizes declared by the archive; CSP tested with Monaco early (it may need a style exception); measure the 500 ms target and add incremental program updates if missed.

**Plan 3, evaluation and delivery:** Juice Shop at a pinned commit with hand triage; Semgrep CE comparison; one or two advisory-based cases; verify the Semgrep and CodeQL claims against vendor documentation; technical report and presentation.
