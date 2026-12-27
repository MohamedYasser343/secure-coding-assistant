# Secure Coding Assistant

Finds eleven kinds of security problem in JavaScript and TypeScript projects, shows how the data gets
there, and explains the fix. CSC412 Software Security course project.

Needs Node 24 and pnpm 11.

```sh
pnpm install
pnpm build
```

An explanation of the internals in Arabic is in
[docs/explainer/project-explained-ar.pdf](docs/explainer/project-explained-ar.pdf).

## Command line

```sh
node apps/cli/dist/main.js scan <directory> [--format text|json|html] [--fail-on critical|high|medium|low]
```

`--help` (`-h`) lists the options and `--version` prints the version.

Exit code 0: nothing at or above `--fail-on` (default `high`; low-confidence findings never fail). 1: found.
2: usage or read error, or no JavaScript or TypeScript file could be scanned (the report is still printed).

A comment `sca-ignore <rule-id>: <reason>` suppresses that rule on its own line and on the next line that is
not only a comment; a blank line ends its reach. An unknown rule id is listed as skipped.

## Web app

```sh
pnpm --filter @sca/web dev       # development
pnpm --filter @sca/web preview   # the production build, after pnpm build
```

The code is analysed in the browser and never sent anywhere.

`apps/web/dist` is a static site. The host **must** send this header: the `<meta>` tag in the page does not
cover the worker that reads the code.

```
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; font-src 'self' data:; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'
```

It expects to be served from the root of its origin.

## Before sharing this repository

It holds unpublished findings about a live application. Hand over only the copy made by
`node benchmarks/export.ts <directory>`, never the repository or its history.

## Limits

| What                       | Limit                             |
| -------------------------- | --------------------------------- |
| Code files per scan        | 3,000                             |
| One code file              | 1 MB                              |
| Zip, compressed / inflated | 20 MB / 100 MB, and at most 100:1 |
| One scan in the web app    | 120 s                             |

Static analysis only; code is not run. Dynamic JavaScript (computed calls, reflection, code held in strings,
`(await import(x)).f()`) can be missed. Libraries without rules are not modelled. A clean report does not
prove the code is secure.

## Development

```sh
pnpm test && pnpm typecheck && pnpm lint && pnpm build
pnpm --filter @sca/web e2e      # uses the installed Chrome
node benchmarks/live.ts <dir>   # time of a live check, per file
```
