# Demonstration script

About eight minutes. Steps 2 to 10 are also run automatically (except clicking through each path step) by `pnpm --filter @sca/web demo`, which
fails if a finding or a "resolved" mark is missing and records `demo.webm` in this folder.

## Before the room

1. `pnpm install && pnpm build`
2. `pnpm --filter @sca/web demo` — it must pass. Copy `demo.webm` to the presentation machine.
3. `pnpm --filter @sca/web preview`, open the address it prints, zoom until the back row can read it.
4. Open a terminal in the repository root with a large font.

## Live

| # | Do | Say |
|---|---|---|
| 1 | Show the start page | Everything runs in this browser. The page's policy forbids any connection, so the code cannot leave the machine. |
| 2 | Load `sql-injection/express-pg` (it is scanned on opening), open the finding | Name, severity, file and line; the path from the request to the query; why it is dangerous; the secure version. |
| 3 | "Apply the fixed version" (it is scanned again) | The finding is listed as resolved. "Back to the vulnerable version" returns to it. |
| 4 | "Open another", load `sql-injection/cross-file`, open the finding, click each step of the path | The input and the query are in different files. Function summaries carry the data across. |
| 5 | Repeat steps 2 and 3, briefly, for: `xss/react`, `command-injection/exec`, `code-injection/eval`, `path-traversal/cross-file`, `ssrf/fetch`, `open-redirect/express`, `insecure-deserialization/node-serialize`, `prototype-pollution/merge`, `hardcoded-secret/jwt`, `weak-crypto/password-md5` | One sentence each: what the attacker controls and what the fix changes. Together that is eleven types. |
| 6 | Open another, paste `const value = 1;`, Open. Type over it: `eval(location.hash);` | The finding appears while typing. |
| 7 | Press Scan, then type over it: `JSON.parse(location.hash);` | It is resolved as soon as the code is right. (Resolved is measured from the last Scan.) |
| 8 | Open another, upload or drop the folder `fixtures/sql-injection/express-pg/vulnerable` | Real use: a whole project, or a zip. |
| 9 | Files and reports → Export HTML, open the file | The security report: counts, findings, fixes, limitations. |
| 10 | `node apps/cli/dist/main.js scan fixtures/sql-injection/express-pg/vulnerable --fail-on high; echo $?` | The same engine fails a CI job: exit code 1. |
| 11 | One slide of results | Say the low recall and the templates gap before anyone asks. |

## If something fails

- The application does not start: play `demo.webm` and talk over it.
- A finding does not appear live: say so, load the built-in example, continue.
- No browser at all: run step 10 and show the report PDF.

## Likely questions

- *Is this just Semgrep underneath?* No. The engine is our own taint analysis on the TypeScript compiler.
  Semgrep appears only in the evaluation, as a comparison.
- *Why is recall low?* Templates are not read; data from the server or a database, and tool and library
  arguments, are not sources; many forms of secret are not recognised; libraries without rules are unknown.
- *Did a person check the results?* Answer truthfully with what is in the report; as delivered, no.
- *Did you test on real applications?* Yes, and it did poorly on the one held-out application: report
  section 10.1. Do not name or describe any unreported weakness in it.
