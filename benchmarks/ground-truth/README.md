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
- Unescaped request data in rendered HTML counts as XSS even if a cookie flag or CSRF
  defence would make it hard to exploit. `text/plain` and JSON responses do not count.
- Types the analyser has no rule for are marked `unsupported`. They are listed, and
  left out of recall.
- Vulnerable dependencies are not analysed by this tool.
- SARIF files that some projects ship (another tool's output) were not opened.

## Limits

The lists are not exhaustive: anything missed by reading is missed here too, and a
true finding outside the list is judged during triage instead.

## Not for publication

`openuserjs/markdown-autolink-reparse` is in a live application and has not been
reported to its maintainers. Do not put its details in the report, slides or demo.
