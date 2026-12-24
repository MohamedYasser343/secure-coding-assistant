# Ground truth

One JSON file per project: the vulnerabilities that recall is measured against.
`express` and `realworld` have none, so no recall is reported for them.

## Who wrote it

Claude (the AI assistant that also helped build the analyser) wrote these lists by
reading the project's own vulnerability material and its source code. No person has
checked them. The lists were committed before the analyser or Semgrep was run on the
held-out projects (`nodejs-goof`, `dvws-node`, `openuserjs`).

## Rules

- An entry is a place where user-controlled data reaches a sink that causes the named
  harm, or a committed secret or weak primitive used for security.
- `locations` holds every line a tool may report for the same vulnerability.
- `type` is the expected rule. `alsoTypes` lists other rules that describe the same
  flaw just as well; a finding of any other type at that line is not a match.
- Unescaped request data in rendered HTML counts as XSS even if a cookie flag or CSRF
  defence would make it hard to exploit. `text/plain` and JSON responses do not count,
  and neither does data in which a browser cannot send markup (a host name, the raw
  request URL).
- Types the analyser has no rule for are marked `unsupported`. They are listed, and
  left out of recall.
- Vulnerable dependencies are not analysed by this tool.
- SARIF files that some projects ship (another tool's output) were not opened.

## Limits

The lists are not exhaustive: anything missed by reading is missed here too, and a
true finding outside the list is judged during triage instead.

## Considered and excluded

Decided before any tool output existed.

| Where                                                                    | Why it is not an entry                                                     |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| dvws-node `users.js:84`                                                  | username reflected as `text/plain`                                         |
| dvws-node `passgen.js:10`                                                | `Math.random` only when the browser has no `crypto`, which does not happen |
| dvws-node `users.js:406`, `soap/user-service.js:78`                      | parser error text; not shown that it repeats input                         |
| dvws-node `notes/+page.svelte:147`, `admin/+page.svelte:105`             | fixed or server-chosen messages                                            |
| juice-shop `fileServer.ts`, `keyServer.ts`, `logfileServer.ts`           | names with `/` are refused                                                 |
| juice-shop `vulnCodeFixes.ts`, `vulnCodeSnippet.ts`                      | the key must match a known challenge first                                 |
| juice-shop `captcha.ts:22`                                               | `eval` of an expression the server built                                   |
| juice-shop `score-board.component.ts:103`, `data-export.component.ts:58` | server-generated content                                                   |
| juice-shop `login.component.ts:69`                                       | OAuth client id, public by design                                          |
| juice-shop `ftp/incident-support.kdbx`                                   | encrypted password database                                                |
| juice-shop `codefixes/`                                                  | copies of code for the coding challenges; not run                          |
| nodejs-goof `utils.js` random id                                         | not used                                                                   |
| openuserjs `groupSelector.html:5`                                        | group names have `<`, `>`, quotes and slashes removed                      |
| openuserjs `routes.js:99,345`                                            | the command takes only the client address                                  |
| openuserjs `app.js:342`                                                  | redirect uses the request's own host                                       |
| openuserjs `user.js:133-270`                                             | redirect target keeps the checked origin                                   |
| openuserjs `scriptViewSourcePage.html:38`                                | echoes the raw request URL, where browsers encode quotes                   |
| openuserjs `@homepageURL`, `@downloadURL`, `@supportURL` (http)          | URL check rejects characters that would be encoded                         |

## Not for publication

`openuserjs` is a live application and none of its entries have been reported to its
maintainers. Do not put their locations or details in the report, slides or demo, and
remove `openuserjs.json`, its scan results and its triage sheet from any copy of this
repository that leaves the team, until they are reported. Counts may be published.
Only the Markdown re-parse step was reproduced (locally, outside the application);
the others come from reading the code.
