# Advisory cases

Analyser at `eval-v1`. Chosen on 2026-12-24, before either version was run. GitHub Advisory Database, npm, newest first: the latest advisory for a program one runs (not a library one imports), with a public fix commit, of a type the analyser has a rule for; one case per project and per type. The candidates were the newest 100 advisories for each CWE whose name or summary reads like an application.

A case counts as detected only if the vulnerable commit has a finding of the advisory's
type in a file the fix changes, and the fixed commit has none there.

| Advisory | Type | Before the fix | After the fix | Detected | All findings before |
|---|---|---|---|---|---|
| [GHSA-r86g-382c-jjp2](https://github.com/advisories/GHSA-r86g-382c-jjp2) | ssrf | none | none | no | 3 |
| [GHSA-4pxc-9x5p-39fc](https://github.com/advisories/GHSA-4pxc-9x5p-39fc) | path-traversal | none | none | no | 4 |
| [GHSA-jq3q-62jc-fqq9](https://github.com/advisories/GHSA-jq3q-62jc-fqq9) | command-injection | none | none | no | 0 |

## Why they were missed

Explanations are the AI assistant's, from reading the code after the run.

- **GHSA-r86g-382c-jjp2**: The flaw is an incomplete list of reserved IP ranges in the proxy's own filter. Whether a filter is complete is a logic question that data-flow rules do not model.
- **GHSA-4pxc-9x5p-39fc**: The path comes from the arguments of an MCP tool. The analyser treats web request data as a source, not the parameters of an exported function or tool.
- **GHSA-jq3q-62jc-fqq9**: The folder and branch names come from the arguments of an MCP tool, which the analyser does not treat as a source, so the execSync calls have no tainted input.
