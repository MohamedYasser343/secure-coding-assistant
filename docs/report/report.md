# Secure Coding Assistant

CSC412 Software Security — Technical Report

Mohamed Yasser (320230023), Mai Emad (320230003), Ahmed Mohamed (320230062)

Egypt-Japan University of Science and Technology (E-JUST)

**Use of AI.** An AI assistant (Claude, by Anthropic) wrote code and text in this project, wrote the ground-truth lists used in the evaluation and judged the findings of both tools. No person has checked those lists or verdicts.

## Contents

[contents]

[pagebreak]

## 1. Problem and scope

Vulnerabilities are often written into a program long before anyone tests it. The course brief asks for an assistant that reads source code, finds at least ten kinds of vulnerability, explains each one and shows how to correct it, with checking while the developer types as a bonus.

Our tool covers **JavaScript and TypeScript** projects, with a focus on Node and Express servers and on browser code. It finds **eleven** kinds of problem, follows data between files, and is meant to be run on real projects, not only on demonstration snippets. It has a web application and a command line, and both use the same analysis engine.

It does not analyse other languages, check dependencies for known vulnerabilities, run the code it reads, use a language model to detect or explain anything, or rewrite code by itself. Detection and all explanation text are deterministic and work offline.

## 2. Similar tools and our contribution

| Tool | What matters for this project | Source |
|---|---|---|
| Semgrep Community Edition | Follows tainted data within one function; cannot follow it across files | [1] |
| GitHub CodeQL | Its CLI licence does not allow analysing code that is not open source, outside academic research, demonstration or paid GitHub Advanced Security | [3] |
| SonarQube | Community Build has no injection detection; Server and Cloud, including the free Cloud plan, do | [4] |
| Snyk Code | A hosted service that accesses the repository (a broker option keeps the code on the user's infrastructure); the free plan lists 100 tests a month | [5], [6] |

Our aim is not to replace these. **Our own contribution** is:

- a taint analysis written for this project on top of the TypeScript Compiler API, with branch-aware flow, recognition of checks that make a value safe, and function summaries that carry data across files;
- eleven rules with their sinks, safe alternatives and explanations;
- an application that runs that engine entirely in the browser, so source code never leaves the machine, shows the path from source to sink, and marks findings resolved after a fix;
- a command line that can fail a CI job, using the same engine.

The TypeScript compiler (parsing and symbol resolution), Monaco (the editor) and React are existing components. No other analysis engine is used.

## 3. Architecture

![Modules of the tool. Dependencies point towards the engine.](figures/architecture.png)

The repository is a pnpm workspace with two libraries and two applications. `packages/engine` takes a list of files (path and content) and returns findings. It uses no Node or browser interfaces, which is why the same code runs in a Web Worker and in the command line, and it has one public function, `analyze`. `packages/report` turns a result into JSON or a standalone HTML page. `apps/web` and `apps/cli` only read files, call the engine and show the result.

| Folder of the engine | Responsibility |
|---|---|
| `project/` | Virtual file system, `tsconfig` path aliases, one TypeScript program, which files are skipped |
| `taint/` | Sources, branch-aware propagation, guards, function summaries |
| `rules/` | One file per vulnerability type and a registry |
| `findings/` | Fingerprints, `sca-ignore` suppression, comparison with an earlier result |

## 4. Design decisions

- **An own engine on the TypeScript compiler**, over wrapping Semgrep or CodeQL. It gives a clear contribution, one language from end to end, and an engine small enough to run in a browser. The price is that dynamic JavaScript causes missed findings.
- **Static single-page application with no server.** "Upload" means choosing files, a folder or a zip in the browser. The page is served with a Content-Security-Policy containing `connect-src 'none'`, so it cannot send code anywhere.
- **Libraries are recognised by import name**, because `node_modules` is not available when a project is uploaded. A sink is written as, for example, `pg:Pool.query`, and local instances exported from one file are followed into others.
- **Every finding carries a confidence.** High means the source and the flow are known. Medium means an assumption, such as that a parameter named `req` is an HTTP request. Low means the data passed through something the engine cannot see into. Low-confidence findings are shown but never fail a command-line run. Section 10 shows how well confidence predicted correctness.
- **A file that cannot be analysed is reported as skipped** and the scan continues.

## 5. Detection techniques

**Virtual program.** All code files are loaded into one TypeScript program. Imports, re-exports, `require` and path aliases are resolved, so a name used in one file leads to its declaration in another. Dependency folders, build output, minified, binary and oversized files are skipped and listed.

**Sources.** Data an attacker can choose: `body`, `query`, `params`, `headers`, `cookies`, `url`, `originalUrl` and `path` of an Express request, what `get()`, `header()` and `param()` read from it, and the client's part of an uploaded file; in the browser the address (`location`, `document.URL`, `referrer`, cookies) and the data of `message` events; Angular route parameters; and `process.argv`.

**Taint propagation.** The engine walks each function in order and keeps, for every variable, which sources reach it and by which steps. It handles assignments, destructuring, concatenation, templates, spreads and calls, and joins the states of the two sides of a branch. A call to a function it cannot see into passes the taint on at low confidence. Converting to a number removes it.

**Sanitizers and guards.** A sanitizer protects only the types it is listed for, for example `DOMPurify.sanitize` for XSS and `path.basename` for path traversal. A guard is a check that decides whether the value goes further: membership in a constant list, an anchored regular expression that admits none of the characters an attack needs, a resolved-path prefix check, a host allowlist on a parsed URL, or a refusal of the keys `__proto__` and `constructor`. Guards work as an early return, as an `if` around the sink, as a loop condition, or inside a helper function. An `async` helper counts only when it is awaited, and a list, pattern or path held in a variable only when that variable is never written again. A check split in two parts, such as "starts with `/`" and "does not start with `//`", counts only when all parts hold.

**Function summaries.** For each function the engine records which parameters reach a sink, what the function returns, and which parameters it checks. A call site applies the summary, including across files and through recursion. Beyond six calls of depth a finding is kept and marked low confidence.

**Pattern rules.** Hardcoded secrets and weak cryptography need no data flow: they match known key formats, literal values stored under secret names, literal signing keys, weak ciphers, fast hashes applied to passwords and `Math.random` used for tokens. Detected secrets are masked everywhere in the result.

**Focused scan for typing.** While the developer types, a large project is re-checked for the edited file only: the engine walks just the files that can affect it, reusing parsed files. Other files that had findings are marked as possibly out of date until the next full scan.

## 6. Supported vulnerabilities

| Vulnerability | CWE | OWASP Top 10:2025 | Severity | Main sinks or patterns |
|---|---|---|---|---|
| SQL Injection | 89 | A05 Injection | Critical | Raw queries of `pg`, `mysql`, `mysql2`, Sequelize, Prisma unsafe raw, Knex raw |
| Cross-Site Scripting | 79 | A05 Injection | High | `innerHTML`, `outerHTML`, `document.write`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, Angular `bypassSecurityTrust*`, HTML sent with `res.send` |
| OS Command Injection | 78 | A05 Injection | Critical | `exec`, `execSync`; `spawn` and `execFile` when a shell runs |
| Code Injection | 94 | A05 Injection | Critical | `eval`, `Function`, `vm`, string timers |
| Path Traversal | 22 | A01 Broken Access Control | High | `fs` calls, `res.sendFile`, `res.download` |
| Server-Side Request Forgery | 918 | A01 Broken Access Control | High | `fetch`, `axios`, `got`, `http.request` |
| Open Redirect | 601 | A01 Broken Access Control | Medium | `res.redirect`, `location` assignment |
| Insecure Deserialization | 502 | A08 Software or Data Integrity Failures | Critical | `node-serialize`; `js-yaml` `load` before version 4 |
| Prototype Pollution | 1321 | not mapped | High | Writes to a key chosen by the input |
| Hardcoded Secret | 798 | A07 Authentication Failures | High | Key formats, secret-named literals, signing keys |
| Weak Cryptography | 327, 916, 338 | A04 Cryptographic Failures | Medium | DES, RC4, ECB; fast password hashes; `Math.random` for tokens |

Each rule has a text saying why the problem is dangerous, an example attack, the correction and a secure code example [7].

**Improper input validation**, named in the brief, is not a single detectable pattern. It is covered by its concrete consequences: the injection, path, redirect, request-forgery, deserialization and prototype-pollution rules all report input that reaches a dangerous operation without an adequate check.

**Buffer overflow**, also named in the brief, is a memory-safety problem of languages such as C. JavaScript and TypeScript check the bounds of their arrays and manage memory themselves, so the tool has no rule for it.

## 7. Web application and command line

The developer chooses a language (JavaScript, TypeScript or automatic), then uploads files, a folder or a zip, pastes code, or loads one of the built-in vulnerable examples. Files, a folder or a zip can also be dropped on the page. Opening a project scans it. Picking more files adds them to the open project, while a folder or a zip replaces it. Edited code can be downloaded, and the app asks before discarding edits.

![The start page.](figures/start.png)

A finding shows its severity, confidence, file and line, the steps from source to sink (each opens its file), why it is dangerous, an example attack and a secure replacement. Lists can be filtered by severity, confidence and type.

![A SQL injection whose input and query are in different files.](figures/finding.png)

After a correction, a new scan lists what disappeared as **resolved**. A finding is not called resolved if its file was deleted or skipped, if it was only suppressed, or if the same file has a new finding of the same rule. The comparison can also start from an imported JSON report.

![The same example after applying the corrected version.](figures/resolved.png)

Results can be exported as JSON or as a standalone HTML report with counts, every finding, suppressed and skipped items and a limitations section.

![The exported HTML report.](figures/export.png)

A line comment `sca-ignore <rule>: <reason>` suppresses a finding and is listed in the report; without a reason it does nothing. It covers its own line and the next line of code, so comments for several rules can be stacked; an unknown rule id is reported. The command line takes the same engine to a build:

```
node apps/cli/dist/main.js scan <directory> [--format text|json|html] [--fail-on critical|high|medium|low]
```

Exit code 0 means nothing at or above the threshold (default `high`), 1 means found, 2 means a usage or read error, or that no file could be scanned.

## 8. Testing

Development was test-first. Every type has at least one pair of projects under `fixtures/`, one vulnerable and one corrected: the vulnerable one must be reported and the corrected one must produce no finding at any confidence. The same folders are the examples in the web application, and a browser test checks that the browser reports what Node reports and that each fixed version shows as resolved.

Unit tests cover cross-file flows, guards, sanitizers, suppression, fingerprints, limits, broken and hostile input, report escaping and the command line. Browser tests cover upload, filtering, live typing, resolved findings, export and import, a zip bomb, markup in file names, and that the application works offline under its security policy. The tests, type check, lint and build run in continuous integration.

## 9. Evaluation method

- **Frozen engine.** All measurements use the version tagged `eval-v1`, set before the held-out projects were scanned. No rule was changed after seeing results.
- **Two sets of projects**, each pinned to a commit. The development set was used while building the tool, so its figures are after tuning. The held-out set was not used for tuning. "Held-out" means only that: the same AI assistant built the rules, wrote the ground truth and judged the findings, and it may already know these public projects.
- **Ground truth** (`benchmarks/ground-truth/`) lists the known vulnerabilities of each project, written from the project's own material and its source, and committed before the held-out projects were scanned. One change followed: after the development scan and before the held-out scan, one held-out entry was removed because it broke the rule about what a browser can send, which made that list one entry shorter. It is not exhaustive. Entries of kinds the tool has no rule for are listed and left out of recall.
- **Triage.** Every finding of the eleven types, from either tool, was judged true or false (`benchmarks/triage/`). The judging was not blind: this tool's rows were judged before Semgrep had run, so the rows added later were known to be Semgrep's, and its rule names were visible.
- **Measures.** Precision is the share of findings judged true. Recall is the share of listed, supported entries that a tool reported. Headline figures count production code only, which by our path rules includes the `examples/` folder of Express. Counts are shown beside every percentage.
- **Comparison.** Semgrep Community Edition 1.190.0 ran in its container without network access, with the registry rulesets `p/javascript`, `p/typescript`, `p/nodejsscan` and `p/secrets` (the first two were identical files). Only findings of the eleven types are compared. The rules' licence allows internal business use and says nothing about academic use, and they are not included in this repository [2].

{{table:projects}}

The two time columns are not a speed comparison. Each is the wall time of one run: ours starts a Node process, Semgrep's starts a container and loads its rulesets.

## 10. Results

{{table:headline}}

With the rulesets we chose, our tool was more precise on both sets. Recall is low for both: on the development set Semgrep found more of the listed entries ({{cell:headline:development+Semgrep CE:Recall}}) than we did ({{cell:headline:development+This tool:Recall}}), and on the held-out set we found more.

Semgrep's figures depend a great deal on one of its four rulesets, `p/nodejsscan`:

{{table:rulesets}}

Without the findings that only that ruleset reports, Semgrep's precision is close to ours and it finds fewer of the listed entries. The difference in precision above is therefore largely a matter of configuration.

### 10.1 By project

{{table:found}}

The held-out figure pools very different projects. Most of it comes from the two vulnerable-by-design ones. On OpenUserJS, the only held-out application that was not written to be vulnerable, our tool found {{cell:found:openuserjs:Found by this tool}} of the listed entries and its single finding there was wrong. That is the closest measurement we have of behaviour on a real application, and it is poor. The list for OpenUserJS has not been confirmed by its maintainers, and its details are deliberately left out of this report. Its ground truth, findings and verdicts are also withheld from the submitted copy of the repository.

### 10.2 What the true positives are

{{table:breakdown}}

True positives and found entries differ because a tool may report a second line of an entry already found, or a real problem that was not on the list.

### 10.3 Only files both tools read

{{table:shared}}

### 10.4 By type and by confidence

{{table:types}}

Cross-site scripting and hardcoded secrets are the clearest gaps (section 11 gives the causes). Perfect figures in some rows rest on one to four cases.

{{table:confidence}}

Confidence did not rank correctness well: high-confidence findings were not more often right than medium ones. Low confidence still matters, because a command-line run ignores it: on the held-out set {{cell:confidence:low:Precision, held-out}} of low-confidence findings were true.

### 10.5 Code that is not production

{{table:areas}}

The development figures include the Express examples. Without that project both tools' precision changes, and the order between them stays the same:

{{table:without-express}}

Semgrep also reported errors while scanning, mostly on Juice Shop ({{cell:outside:juice-shop:Semgrep errors}}) and a few on OpenUserJS ({{cell:outside:openuserjs:Semgrep errors}}), so parts of those projects may not have been fully checked by it.

### 10.6 Cases from real advisories

The brief suggests real GitHub advisories. Cases were chosen by a rule fixed before either version was scanned: from the GitHub Advisory Database, the newest npm advisory for a program one runs, with a public fix commit, of a type the tool has a rule for, one per project and per type. A case counts only if the vulnerable commit has a finding of that type in a file the fix changes and the fixed commit has none.

{{include:benchmarks/advisories/results.md#| Advisory}}

None of the three was detected.

- One is an incomplete list of reserved IP ranges inside a proxy's own filter. Whether a filter is complete is a question of logic that data-flow rules do not model.
- Two are MCP servers, where the dangerous value arrives as the argument of a tool. The engine does not treat function or tool arguments as attacker-controlled.

Three cases are too few for a rate. Two being MCP servers reflects what was newest, so this sample says more about that kind of program than about web applications.

### 10.7 Speed of checking while typing

Time of the focused scan over every file, measured in Node with parsed files cached (`node benchmarks/live.ts`, on an Intel Core i7-1255U):

```
{{include:benchmarks/results/live.txt}}
```

The target was about half a second on a mid-sized project. It is met on Express. It is missed on Juice Shop, the largest project, where almost every file takes a little longer than that and one large vendored script takes several seconds. The web application also waits 400 ms after typing stops before it starts.

## 11. False positives, misses and limitations

**False positives** of our tool in production code, grouped from the triage notes:

- a check the engine does not recognise makes the value safe: a route that refuses names containing `/`, a key that must match a known item, a fixed list applied another way, or the `root` option of `res.download`;
- what is sent cannot run as a page: an object or array that becomes JSON, XML built by the server, or a host name, in which a browser cannot send markup;
- a value that looks like a secret is public by design, such as a contract address.

**Misses.** For our tool, by whether it could read the file at all:

{{table:misses}}

The causes, from the missed entries:

- HTML templates and other files that are not JavaScript or TypeScript are not read;
- data that comes back from the server to the browser, or out of a database, is not a source, so stored cross-site scripting is missed even in files that are read;
- a secret is found only by a known key format, a secret-like name with a value that does not look like a word or a placeholder, or the signing key of two libraries. Keys passed to other functions, short or word-like passwords and key files are missed;
- arguments of exported functions and of tool interfaces are not sources;
- libraries without rules are unknown;
- dynamic JavaScript: computed calls, reflection, code held in strings, `(await import(x)).f()`;
- logic errors, missing authorisation and flawed filters are outside what data-flow rules can see.

**Limits** of one scan: 3,000 code files, 1 MB per file, and in the web application 120 seconds and zips of at most 20 MB (100 MB inflated, at most 100 to 1).

**Changes after the evaluation.** The figures in this report come from the version tagged `eval-v1`. The engine was improved afterwards, as described in section 5: more request data is a source, and several checks that prove nothing are no longer accepted. These changes were not evaluated, so no figure here speaks for them.

**Limits of the evaluation:** one AI author for tool, ground truth and triage, with no human check; lists that are not exhaustive; few projects, most of them deliberately vulnerable; small counts per type; one run of each tool.

**A clean report does not prove that code is secure.**

## 12. Safety of the tool

A tool that reads untrusted code must not be harmed by it.

- Analysed code is parsed, never executed or imported.
- The web application sends nothing: analysis runs in a worker and the page's policy forbids connections. The host of the static site must send that policy as a header, because a `<meta>` tag does not cover the worker.
- Zip archives are limited by the bytes actually inflated, not by the sizes they declare; entry names are only keys in memory.
- File names and code are escaped in the interface and in the HTML report.
- Secrets found in the code are masked in results and exports.
- Very deeply nested files are skipped instead of crashing the scan, and a scan that runs too long is stopped with its worker.

## 13. Future work

In the order the evaluation suggests:

1. Read HTML templates and follow values into them.
2. Treat stored data, server responses and the parameters of tool and library entry points as sources, as an option, and recognise more forms of secret.
3. Calibrate confidence against triaged results.
4. Add rules for more libraries and for browser-only and server-only sinks.
5. Have people write and check the ground truth, and measure on more applications that were not built to be vulnerable.

## References

1. Semgrep, "Semgrep Pro vs. OSS". https://docs.semgrep.dev/semgrep-pro-vs-oss (read 2026-12-24)
2. Semgrep, "Semgrep Rules License". https://semgrep.dev/legal/rules-license (read 2026-12-24)
3. GitHub, "CodeQL CLI license". https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md (read 2026-12-24)
4. SonarSource, "Feature comparison". https://docs.sonarsource.com/sonarqube-community-build/feature-comparison-table.md (read 2026-12-24)
5. Snyk, "Plans". https://snyk.io/plans/ (read 2026-12-24)
6. Snyk, "How Snyk handles your data". https://docs.snyk.io/snyk-data-and-governance/how-snyk-handles-your-data (read 2026-12-24)
7. OWASP, "OWASP Top 10:2025". https://top10.owasp.org/
8. MITRE, "Common Weakness Enumeration". https://cwe.mitre.org/
9. OWASP, "Application Security Verification Standard". https://owasp.org/www-project-application-security-verification-standard/
10. OWASP, "Secure Coding Practices Quick Reference Guide". https://owasp.org/www-project-secure-coding-practices-quick-reference-guide/
