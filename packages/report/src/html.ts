import type { Finding, ScanResult, Severity } from "@sca/engine";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
const LIMITATIONS =
  "Static analysis only; code is not run. Dynamic JavaScript (computed calls, reflection, code held in strings) can be missed. Libraries without rules are not modelled. A clean report does not prove the code is secure.";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
/** Everything that is not written here by hand goes through this. */
const esc = (value: unknown) => String(value).replace(/[&<>"']/g, (char) => ENTITIES[char]!);

const title = (severity: Severity) => severity[0]!.toUpperCase() + severity.slice(1);

const STYLE = `
:root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
body { max-width: 62rem; margin: 2rem auto; padding: 0 1rem; }
h1 { margin-bottom: 0; }
table { border-collapse: collapse; margin: 0 2rem 1rem 0; display: inline-table; vertical-align: top; }
th, td { text-align: left; padding: .2rem .8rem; border-bottom: 1px solid #8884; font-weight: normal; }
caption { text-align: left; font-weight: 700; }
article { border: 1px solid #8884; border-left: 6px solid; border-radius: 6px; padding: 0 1rem; margin: 1rem 0; }
.critical { border-left-color: #b3261e; } .high { border-left-color: #d9730d; }
.medium { border-left-color: #c9a100; } .low { border-left-color: #64748b; }
pre, code { font-family: ui-monospace, monospace; font-size: .9em; }
pre { background: #8881; padding: .6rem; border-radius: 4px; overflow-x: auto; white-space: pre-wrap; }
li code { overflow-wrap: anywhere; }
`;

const table = (caption: string, rows: [string, number][]) =>
  `<table><caption>${caption}</caption>${rows
    .map(([label, count]) => `<tr><th scope="row">${esc(label)}</th><td>${count}</td></tr>`)
    .join("")}</table>`;

function article(finding: Finding): string {
  const { explain } = finding;
  return `<article class="${esc(finding.severity)}">
<h3>${title(finding.severity)}: ${esc(finding.title)}</h3>
<p><code>${esc(finding.file)}:${finding.line}:${finding.column}</code> · ${esc(finding.confidence)} confidence · CWE-${finding.cwe} · OWASP ${esc(finding.owasp ?? "not mapped")}</p>
${finding.note ? `<p>${esc(finding.note)}</p>` : ""}
<h4>Path</h4>
<ol>${finding.path.map((step) => `<li><code>${esc(step.file)}:${step.line}</code> <code>${esc(step.text)}</code></li>`).join("")}</ol>
<h4>Why it is dangerous</h4><p>${esc(explain.why)}</p>
<h4>Example attack</h4><p>${esc(explain.attack)}</p>
<h4>How to fix it</h4><p>${esc(explain.fix)}</p>
<pre>${esc(explain.secureExample)}</pre>
</article>`;
}

const list = (items: string[]) =>
  items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>` : "<p>None.</p>";

/** One standalone file: no scripts, nothing loaded from anywhere. */
export function toHtml(result: ScanResult): string {
  const { findings } = result;
  const bySeverity = SEVERITIES.map((severity): [string, number] => [
    title(severity),
    findings.filter((finding) => finding.severity === severity).length,
  ]);
  const types = new Map<string, number>();
  for (const finding of findings) types.set(finding.title, (types.get(finding.title) ?? 0) + 1);
  const ordered = [...findings].sort(
    (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity),
  );

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Security report</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Security report</h1>
<p>${findings.length} finding(s) in ${result.scannedFiles.length} scanned file(s).</p>
<h2>Summary</h2>
${table("By severity", bySeverity)}
${table("By type", [...types])}
<h2>Findings</h2>
${ordered.length ? ordered.map(article).join("\n") : "<p>None.</p>"}
<h2>Suppressed</h2>
${list(result.suppressed.map((f) => `${esc(f.title)} at <code>${esc(f.file)}:${f.line}</code>: ${esc(f.reason)}`))}
<h2>Skipped files</h2>
${list(result.skipped.map((s) => `<code>${esc(s.file)}</code>: ${esc(s.reason)}`))}
<h2>Limitations</h2>
<p>${LIMITATIONS}</p>
</body>
</html>
`;
}
