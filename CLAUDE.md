# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A static security analyser for JavaScript/TypeScript (eleven vulnerability types) with a CLI and a browser app. CSC412 course project; the brief is `CSC412-SoftwareSecurity-Project.pdf`. `README.md` covers CLI usage, limits and hosting.

## Commands

Needs Node 24 and pnpm 11.

```sh
pnpm install
pnpm test                 # vitest: engine, report, cli, web units, benchmarks
pnpm typecheck
pnpm lint                 # biome check; `pnpm format` applies fixes
pnpm build                # apps/cli/dist and apps/web/dist

pnpm vitest run packages/engine/test/fixtures.test.ts -t "ssrf/fetch"   # one unit test
pnpm --filter @sca/web dev
pnpm --filter @sca/web e2e                                              # all Playwright tests
pnpm --filter @sca/web exec playwright test e2e/workspace.spec.ts -g "pasted code"

node apps/cli/dist/main.js scan <directory>    # after pnpm build
```

- Test, typecheck and lint can run side by side. `pnpm test` also builds the CLI, and e2e also builds the web app, so do not run either alongside `pnpm build`.
- e2e tests the production build (the CSP exists only there) on port 4173, with the installed Chrome locally and Playwright's Chromium in CI.
- TypeScript scripts run directly with `node file.ts`; relative imports carry the `.ts` extension.

## Architecture

pnpm workspace; `cli` and `web` depend on `report` and `engine`, and `report` depends on `engine`. Packages are consumed as TypeScript source through `exports`, with no build step of their own.

### Engine (`packages/engine`)

`analyze(files, options)` in `src/index.ts` is the entry point: virtual files in, `ScanResult` out. A scan goes through:

1. `project/virtual.ts` builds a `ts.Program` over the in-memory files, resolving relative imports and tsconfig aliases. `node_modules` is never available, so libraries are known only by import specifier.
2. `project/origin.ts` answers "what is this expression?". `originOf` returns a string such as `pg:Pool.connect.query` or `global:eval`: module, colon, then the chain of members and calls. `node:` is stripped and `fs/promises` becomes `fs`. Rule `callee` and sanitizer strings and the regexes in `taint/sources.ts` are matched against this form.
3. `findings/patterns.ts` runs the pattern rules (secrets, weak crypto) on every file.
4. `taint/interpret.ts` walks statements branch by branch, carrying a `State` of variable paths to `Flow`s (`taint/flow.ts`). A flow records which rules it has been `cleared` for: a sanitizer or guard (`taint/guards.ts`) clears only the rules it really protects against. Calls between functions and files go through per-function summaries (`taint/summaries.ts`).
5. `findings/collector.ts` deduplicates and masks secrets, then `findings/suppress.ts` applies `sca-ignore <rule-id>: <reason>` comments.

Constraints that span files:

- The engine uses no DOM or Node APIs; its own `tsconfig.json` checks `src` with neither in scope.
- Analysed code is never executed or imported. A file that cannot be parsed or analysed goes to `skipped` and the scan continues.
- `typescript` stays pinned to 6.0.3; 7.x lacks the in-process Compiler API used here.
- Unknown calls and the call depth limit lower a flow's confidence to `low`; they do not drop it.
- A scan with `focus` (live checking) must report exactly what a full scan says about that file. `project/importers.ts` picks the files to walk, and `test/focus.test.ts` compares the two. All files are still pattern-scanned so that secrets stay masked.
- Fingerprints name a finding by rule, file, enclosing name and sink text, not by line. The "resolved" logic (`findings/baseline.ts`) depends on that.

### Rules and fixtures

A rule is a declarative object in `src/rules/<rule-id>.ts` (shape in `rules/types.ts`): either `taint` with sinks and sanitizers, or `pattern` with a `match` function. CWE and severity belong to the sink or match. Behaviour the shape cannot express goes in the engine, not in a special case inside one rule.

A new rule also needs its id in `rule-ids.ts`, an entry in `rules/registry.ts`, and a `fixtures/<rule-id>/<case>/{vulnerable,fixed}/` pair. Check `NEEDS` in `taint/guards.ts` and the CWE map in `benchmarks/semgrep.ts` as well.

Fixtures are discovered from the directory. The `vulnerable` side must yield its rule; the `fixed` side must yield no finding of any rule at any confidence, and no skipped file. They are also the web app's built-in examples and drive the e2e parity tests (browser output equals Node output).

### Web app (`apps/web`)

- The engine runs only in `src/worker/engine.worker.ts`. UI code imports engine types, plus the compiler-free subpaths `@sca/engine/{files,config,baseline,rule-ids}`; keep those modules free of `typescript` imports. `scripts/check-bundle.ts` fails the build if the compiler reaches the UI bundle.
- `worker/client.ts` runs one job at a time. `analyze` cannot be interrupted, so cancel and timeout terminate the worker. A newer live check replaces a queued one.
- `state/results.ts` separates explicit scans, which build the baseline, from live checks, which never add to it.
- User code never leaves the browser. The CSP is `connect-src 'none'`, defined in `vite.config.ts` and repeated in `README.md` for hosts; change both together.

File names, code and imported reports are untrusted everywhere: `report/src/html.ts` escapes every value, `report/src/json.ts` validates imports, and the CLI replaces control characters.

## Skills

Before starting a task, check the skills available in the session, load the ones that fit with the Skill tool, and follow them while working. Pick by the task, usually one or two; the table lists good matches, not the only ones. If a skill is not installed, carry on without it. Where a skill and this file disagree, this file wins.

| Task                                                   | Skill                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Rule, engine or CLI behaviour                          | `tdd`                                                                        |
| Wrong result, crash or slow scan with an unclear cause | `diagnosing-bugs`                                                            |
| Moving module boundaries or changing an interface      | `codebase-design`                                                            |
| Web interface                                          | `impeccable` or `frontend-design:frontend-design`, keeping the existing look |
| Exploring the web app as a user, beyond the e2e suite  | `flow-e2e`                                                                   |
| Reviewing a finished change                            | `code-review`                                                                |
| About to say the work is done                          | `verification-before-completion`                                             |
| Editing this file                                      | `writing-for-agents`                                                         |

## Changing the tool

When asked to modify the tool:

1. **Scope.** Compare the request with "Non-goals" and "Anti-goals" in `docs/superpowers/specs/2026-12-23-secure-coding-assistant-design.md`. If it conflicts (another language, a backend, LLM detection, automatic rewriting), say so and ask before starting.
2. **Failing test first.** Work on a branch and write the test that shows the wanted behaviour, then the change. For a detection change, test both directions: the unsafe code is reported and the closest safe code stays quiet.
3. **Make the change where it belongs:**

| Request                            | Where                                                                                                                                | Also update                                                                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Detect another library or function | a sink in `rules/<rule-id>.ts`                                                                                                       | a test in `packages/engine/test/`; a fixture pair if it is worth showing as an example                                                                  |
| New vulnerability type             | see "Rules and fixtures"                                                                                                             | every place that says "eleven": `README.md`, `docs/report/report.md`, `docs/slides/build.ts`, `docs/delivery/rubric.md`, `apps/web/demo/record.spec.ts` |
| False positive                     | the sink's `when`, a sanitizer, or `taint/guards.ts`                                                                                 | a test that the unsafe variant is still reported                                                                                                        |
| Missed vulnerability               | find the step that loses it: `originOf`, `taint/sources.ts`, the sink, or `taint/interpret.ts`                                       | a test with the smallest code that shows it                                                                                                             |
| Explanation or fix text            | `explain` in the rule                                                                                                                | nothing: CLI, web app and reports all read it                                                                                                           |
| Shape of `ScanResult` or `Finding` | `packages/engine/src/types.ts`                                                                                                       | `parseJson` in `packages/report/src/json.ts`, and `html.ts`; reports exported earlier must still import, or `version` changes                           |
| Limits                             | `packages/engine/src/config.ts`; for zips `apps/web/src/upload/{zip.ts,Pickers.tsx}`; web time limit `apps/web/src/worker/client.ts` | `README.md` and section 11 of `report.md`                                                                                                               |
| Web interface                      | `apps/web/src`                                                                                                                       | the matching spec in `apps/web/e2e/`; report figures if a pictured screen changed                                                                       |

4. **Verify.** Run test, typecheck and lint, then `pnpm build`, then e2e if the engine, report package, fixtures or web app changed. For engine changes that could affect speed, compare `node benchmarks/live.ts <directory>` before and after. Done means all of them pass, with no fixture or test weakened to get there.
5. **Documents.** Update what the change made untrue in `README.md`, this file and `report.md`, and rebuild the report or slides if their source changed.

Leave the evaluation results and the `eval-v1` tag as they are: a change to the tool does not need a new evaluation. If the owner asks for one, first settle where the new results go, because `run.ts` writes to `benchmarks/results/sca/` and would overwrite the frozen ones. Once a change is made because of a held-out result, that project no longer counts as held out for the new version.

## Evaluation (`benchmarks/`)

Published figures come from the analyser at git tag `eval-v1`, which `benchmarks/run.ts` builds in its own worktree. Engine changes on `main` do not alter them; results from a later engine are reported separately, never in place of the frozen ones.

```sh
node benchmarks/fetch.ts                                  # pinned projects into benchmarks/.cache
node benchmarks/run.ts <sca|semgrep> <development|held-out>   # semgrep needs Docker
node benchmarks/pool.ts <development|held-out>            # triage/*.csv, keeping existing verdicts
node benchmarks/tables.ts                                 # results/tables.{md,json}
```

- The development set was used for tuning; the held-out set was not. Keep them distinct in any claim.
- Do not commit third-party code or Semgrep rule text; result files hold locations only.
- Ground truth and triage verdicts were written by an AI assistant. Do not describe them as checked by a person.

**Disclosure hold:** the repository contains unpublished findings about a live application. Read "Not for publication" in `benchmarks/ground-truth/README.md` before writing about results, and share only a copy made with `node benchmarks/export.ts <directory>`. The copy leaves out the held files and the git history; every other tracked file is included, this one too. `benchmarks/test/export.test.ts` checks them for leaks.

## Report and slides (`docs/`)

`docs/delivery/` holds built files. Edit `docs/report/report.md` or `docs/slides/build.ts`, then rebuild:

```sh
node docs/report/build.ts    # report.docx and report.pdf; needs LibreOffice (soffice)
node docs/slides/build.ts    # presentation.pptx; needs zip
```

`docs/explainer/` is an Arabic explanation of the internals. It is written by hand against the code, so a change it describes needs `explainer.html` updated and the PDF printed again:

```sh
google-chrome --headless --no-pdf-header-footer --print-to-pdf=docs/explainer/project-explained-ar.pdf docs/explainer/explainer.html
```

The images in `docs/report/figures/` come from `node apps/web/scripts/figures.ts`, after `pnpm build`.

Evaluation figures in `report.md` are written as `{{table:name}}` or `{{cell:table:row:column}}`, filled from `benchmarks/results`. A percentage or `3/4`-style count typed by hand stops the build.

`docs/superpowers/` has the design spec and plans. They record intent and scope (including non-goals), but the code has moved on in places; trust the code for structure.
