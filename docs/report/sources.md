# Sources for statements about other tools

Read on 2026-12-24 from the vendors' own pages (retrieved by the AI assistant).

| Statement the report may make | Source |
|---|---|
| Semgrep Community Edition tracks tainted data within a single function; it does constant propagation across functions in one file, and cannot follow data across files. | https://docs.semgrep.dev/semgrep-pro-vs-oss |
| Semgrep Registry rules are licensed for the user's own internal business purposes and may not be distributed. The licence says nothing about academic use. | https://semgrep.dev/legal/rules-license |
| The CodeQL CLI licence does not allow analysing a codebase that is not open source, outside academic research, demonstration or a paid GitHub Advanced Security licence. | https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md |
| SonarQube Community Build has no injection vulnerability detection; SonarQube Server and Cloud, including the free Cloud plan, do. | https://docs.sonarsource.com/sonarqube-community-build/feature-comparison-table.md |
| Snyk's free plan lists 100 Snyk Code tests a month. | https://snyk.io/plans/ |
| Snyk is a hosted service that accesses repository code to analyse it (a broker option keeps the codebase on the user's infrastructure). | https://docs.snyk.io/snyk-data-and-governance/how-snyk-handles-your-data |

Dropped: any claim that injection analysis in SonarQube starts only in a paid plan (false).
