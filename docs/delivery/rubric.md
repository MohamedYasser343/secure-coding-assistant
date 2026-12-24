# Where each rubric row is answered

| Rubric row | Marks | Report | Demonstration step | Code |
|---|---|---|---|---|
| System Design and Architecture | 15 | 3, 4, 12 | 1 | `packages/engine`, `packages/report`, `apps/` |
| Vulnerability Detection | 25 | 5, 6, 10 | 2 to 5 | `packages/engine/src/{taint,rules}`, `fixtures/` |
| Developer Interface and Usability | 15 | 7 | 1, 2, 8, 9 | `apps/web`, `apps/cli` |
| Security Reporting and Recommendations | 15 | 6, 7 | 2, 9 | `packages/engine/src/rules`, `packages/report` |
| Testing and Evaluation | 15 | 8 to 11 | 3, 11 | `packages/*/test`, `apps/web/e2e`, `benchmarks/` |
| Technical Report and Presentation | 15 | whole report | slides | `docs/` |
| Bonus: checking while typing | 10 | 5, 10.7 | 6, 7 | `apps/web/src/editor`, `focus` in `analyze` |

## Brief requirements

| Requirement | Where |
|---|---|
| Upload a file or project | Start page: files, folder, zip, paste |
| Select the language | "Language" menu |
| Locations with file and line | Findings list and detail |
| At least ten vulnerability types | Eleven (report section 6) |
| Severity, explanation, secure correction | Finding detail and exported report |
| Summary security report | Export HTML / JSON |
| At least ten vulnerable examples, with remediation | `fixtures/`, demonstration steps 2 to 5 |
| False positives and limitations | Report section 11 |
| Own contribution | Report section 2 |
| Presentation | `presentation.pptx` |
