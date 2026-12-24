/** `node docs/slides/build.ts`: docs/delivery/presentation.pptx. Figures come from tables.json. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pptxgen from "pptxgenjs";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const { whole } = JSON.parse(readFileSync(here("../../benchmarks/results/tables.json"), "utf8"));
const percent = ({ ok, of }: { ok: number; of: number }) => Math.round((100 * ok) / of);
const counts = ({ ok, of }: { ok: number; of: number }) => `${ok}/${of}`;

const NAVY = "14213D";
const INK = "1B1B1F";
const AMBER = "FCA311";
const TINT = "EEF1F6";
const GREY = "6B7280";
const WHITE = "FFFFFF";
const HEAD = "Cambria";
const BODY = "Calibri";

const Pptx = pptxgen as unknown as typeof pptxgen.default;
const pres = new Pptx();
pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inches
pres.theme = { headFontFace: HEAD, bodyFontFace: BODY };
pres.title = "Secure Coding Assistant";

const title = (color: string) => ({
  placeholder: {
    options: { name: "title", type: "title" as const, x: 0.6, y: 0.4, w: 12.1, h: 0.9, fontFace: HEAD, fontSize: 30, bold: true, color, margin: 0, align: "left" as const },
    text: "",
  },
});
pres.defineSlideMaster({ title: "LIGHT", background: { color: WHITE }, objects: [title(NAVY)], slideNumber: { x: 12.5, y: 7.0, fontSize: 10, color: GREY } });
pres.defineSlideMaster({ title: "DARK", background: { color: NAVY }, objects: [title(WHITE)] });

type Slide = ReturnType<typeof pres.addSlide>;
const slide = (heading: string, notes: string, masterName = "LIGHT") => {
  const s = pres.addSlide({ masterName });
  s.addText(heading, { placeholder: "title" });
  s.addNotes(notes);
  return s;
};
const text = (s: Slide, value: string, x: number, y: number, w: number, h: number, options: object = {}) =>
  s.addText(value, { x, y, w, h, fontSize: 18, color: INK, margin: 0, valign: "top", isTextBox: true, ...options });
const bullets = (s: Slide, items: string[], x: number, y: number, w: number, h: number) =>
  s.addText(
    items.map((item, i) => ({ text: item, options: { bullet: true, breakLine: i < items.length - 1 } })),
    { x, y, w, h, fontSize: 18, color: INK, margin: 0, valign: "top", paraSpaceAfter: 12, isTextBox: true },
  );
const card = (s: Slide, x: number, y: number, w: number, h: number, head: string, body: string, fill = TINT) => {
  s.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: fill }, line: { color: fill } });
  text(s, head, x + 0.2, y + 0.18, w - 0.4, 0.5, { fontSize: 18, bold: true, color: NAVY });
  text(s, body, x + 0.2, y + 0.72, w - 0.4, h - 0.88, { fontSize: 16 });
};
const picture = (s: Slide, file: string, x: number, y: number, w: number, h: number, altText: string) => {
  const path = here(`../report/figures/${file}`);
  const data = readFileSync(path);
  const ratio = data.readUInt32BE(20) / data.readUInt32BE(16);
  const width = Math.min(w, h / ratio);
  s.addImage({ path, x: x + (w - width) / 2, y, w: width, h: width * ratio, altText });
};
const table = (s: Slide, rows: string[][], x: number, y: number, colW: number[], fontSize = 14) =>
  s.addTable(
    rows.map((row, r) =>
      row.map((cell) => ({ text: cell, options: r === 0 ? { bold: true, color: WHITE, fill: { color: NAVY } } : {} })),
    ),
    { x, y, w: colW.reduce((a, b) => a + b, 0), colW, fontSize, color: INK, border: { type: "solid", color: "D1D5DB", pt: 1 }, rowH: 0.45, valign: "middle" },
  );

// 1
const cover = slide("Secure Coding Assistant", "Who we are and what we built, in one sentence.", "DARK");
text(cover, "Finds eleven kinds of security problem in JavaScript and TypeScript, shows how the data gets there, and explains the fix", 0.6, 2.2, 10.5, 1.6, { fontSize: 24, color: WHITE });
text(cover, "CSC412 Software Security · Egypt-Japan University of Science and Technology (E-JUST)", 0.6, 4.6, 11.5, 0.4, { color: AMBER, bold: true });
text(cover, "Mohamed Yasser 320230023 · Mai Emad 320230003 · Ahmed Mohamed 320230062", 0.6, 5.1, 11, 0.4, { color: WHITE, fontSize: 16 });

// 2
const problem = slide("Mistakes are cheapest to fix while typing", "The brief: analyse, detect at least ten types, explain and correct, on the fly as a bonus.");
[
  ["11", "vulnerability types, each with an example attack and a secure replacement"],
  ["2", "front ends on one engine: a web application and a command line for CI"],
  ["0", "bytes of your code sent anywhere: analysis runs in the browser"],
].forEach(([number, label], i) => {
  const x = 0.6 + i * 4.15;
  problem.addShape(pres.ShapeType.roundRect, { x, y: 2.0, w: 3.8, h: 3.6, rectRadius: 0.1, fill: { color: TINT }, line: { color: TINT } });
  text(problem, number!, x, 2.3, 3.8, 1.6, { fontSize: 88, bold: true, color: NAVY, align: "center", fontFace: HEAD });
  text(problem, label!, x + 0.35, 4.1, 3.1, 1.2, { align: "center" });
});

// 3
const shows = slide("Every finding shows the way from input to damage", "A SQL injection across three files: route, service, database.");
picture(shows, "finding.png", 0.6, 1.5, 12.1, 5.6, "The application showing a SQL injection with its path across three files");

// 4
const arch = slide("One engine, two front ends", "The engine uses no Node or browser interfaces, so the same code runs in both.");
picture(arch, "architecture.png", 0.6, 1.6, 8.2, 5.3, "Module diagram: web and command line call the engine; the report package renders results");
bullets(arch, ["TypeScript monorepo", "Engine: files in, findings out", "Web: React, Monaco, a Web Worker", "CLI: exit code fails the build"], 9.2, 2.0, 3.5, 4);

// 5
const how = slide("How a flow is detected", "Our own taint analysis on the TypeScript Compiler API. Pattern rules cover secrets and weak cryptography.");
[
  ["1. Source", "Request data, browser address, messages, process arguments"],
  ["2. Follow", "Assignments, templates, calls, both sides of a branch"],
  ["3. Guards", "Allowlists, path prefix, key checks and sanitizers clear only what they protect"],
  ["4. Summaries", "Per function, so data crosses files"],
  ["5. Sink", "Report the path, a severity and a confidence"],
].forEach(([head, body], i) => card(how, 0.6 + i * 2.46, 2.0, 2.25, 2.8, head!, body!));
text(how, "req.query.name  →  findUser(name)  →  run(`… '${name}'`)  →  pool.query(sql)", 0.6, 5.5, 12.1, 0.6, { fontFace: "Courier New", fontSize: 18, align: "center", color: NAVY });

// 6
const types = slide("Eleven types", "Improper input validation is covered through these concrete cases. Buffer overflow does not apply to JavaScript.");
table(types, [
  ["Type", "CWE", "Severity"],
  ["SQL Injection", "89", "Critical"],
  ["OS Command Injection", "78", "Critical"],
  ["Code Injection", "94", "Critical"],
  ["Insecure Deserialization", "502", "Critical"],
  ["Cross-Site Scripting", "79", "High"],
  ["Path Traversal", "22", "High"],
], 0.6, 1.8, [3.4, 1.0, 1.4], 16);
table(types, [
  ["Type", "CWE", "Severity"],
  ["Server-Side Request Forgery", "918", "High"],
  ["Prototype Pollution", "1321", "High"],
  ["Hardcoded Secret", "798", "High"],
  ["Open Redirect", "601", "Medium"],
  ["Weak Cryptography", "327, 916, 338", "Medium"],
], 6.95, 1.8, [3.2, 1.4, 1.2], 16);

// 7
const others = slide("What exists, and what is ours", "Claims about other tools are from their vendors' pages, read on 2026-12-24.");
table(others, [
  ["Tool", "What matters here"],
  ["Semgrep CE", "Taint stays within one function"],
  ["CodeQL", "CLI licence limits use on closed code"],
  ["SonarQube", "No injection detection in Community Build"],
  ["Snyk Code", "Hosted service reads the repository"],
], 0.6, 1.8, [1.8, 4.5], 15);
card(others, 7.3, 1.8, 5.4, 4.2, "Our contribution", "A taint engine written for this project, with guards and cross-file summaries.\n\nEleven rules with explanations.\n\nIt runs entirely in the browser.\n\nResolved findings after a fix, and a CI exit code from the same engine.");

// 8
const method = slide("How we measured, and how far to trust it", "Say clearly that one AI assistant built the tool, wrote the answer key and judged the findings.");
card(method, 0.6, 1.8, 3.9, 3.6, "Frozen first", "The engine was tagged before the held-out projects were scanned. No rule changed afterwards.");
card(method, 4.72, 1.8, 3.9, 3.6, "Two sets", "Five projects used while building (after tuning). Three held out: two vulnerable by design, one real application.");
card(method, 8.84, 1.8, 3.9, 3.6, "One baseline", "Semgrep Community Edition, same code, same eleven types, every finding of those types judged.");
card(method, 0.6, 5.6, 12.14, 1.5, "Limit", "The same AI assistant wrote the rules, the list of known vulnerabilities and the verdicts. No person checked them.", "FFF1D6");

// 9
const results = slide("Fewer false alarms in this setup, but both tools miss most", "Semgrep ran with four registry rulesets. Without what only p/nodejsscan reports, its precision is close to ours and its recall lower. Recall: Semgrep is ahead on development, we are ahead on held-out.");
const series = (name: string, tool: "sca" | "semgrep") => ({
  name,
  labels: ["Precision, development", "Precision, held-out", "Recall, development", "Recall, held-out"],
  values: (["precision", "recall"] as const).flatMap((m) => (["development", "held-out"] as const).map((set) => percent(whole[set][tool][m]))),
});
results.addChart(pres.ChartType.bar, [series("This tool", "sca"), series("Semgrep CE", "semgrep")], {
  x: 0.6, y: 1.35, w: 12.1, h: 3.95, barDir: "col", chartColors: [NAVY, AMBER], showValue: true, dataLabelFormatCode: '0"%"', dataLabelPosition: "outEnd",
  valAxisMinVal: 0, valAxisMaxVal: 100, valAxisHidden: true, valGridLine: { style: "none" }, showLegend: true, legendPos: "t", legendFontSize: 14, catAxisLabelFontSize: 13,
});
table(results, [
  ["", "Precision, development", "Precision, held-out", "Recall, development", "Recall, held-out"],
  ...(["sca", "semgrep"] as const).map((tool) => [
    tool === "sca" ? "This tool" : "Semgrep CE",
    ...(["precision", "recall"] as const).flatMap((m) => (["development", "held-out"] as const).map((set) => counts(whole[set][tool][m]))),
  ]),
], 0.6, 5.3, [2.1, 2.5, 2.5, 2.5, 2.5], 13);
text(results, "Semgrep's precision depends heavily on the p/nodejsscan ruleset: without what only it reports, it is close to ours.", 0.6, 6.85, 11.5, 0.35, { fontSize: 13, color: GREY });

// 10
const fails = slide("Where it fails", "Say these before being asked. No details of any unreported weakness in a real application.");
card(fails, 0.6, 1.8, 5.95, 2.4, "A real application", "On the one held-out application not built to be vulnerable, none of the listed entries was found and the single finding was wrong.");
card(fails, 6.79, 1.8, 5.95, 2.4, "Templates and stored data", "Templates are not read, and data from the server or a database is not treated as input: most listed cross-site scripting is missed.");
card(fails, 0.6, 4.45, 5.95, 2.4, "Real advisories", "None of three recent cases was detected: tool arguments are not treated as input, and a flawed filter is not a data flow.");
card(fails, 6.79, 4.45, 5.95, 2.4, "Confidence", "High-confidence findings were not more often right than medium ones.");

// 11
const demo = slide("Demonstration", "Follow docs/delivery/demo/script.md. Fallback: demo.webm.");
[
  "Scan, read the path and explanation, apply the fix, see it resolved: eleven types",
  "Type a vulnerability and watch it appear",
  "Upload a folder, export the report",
  "Fail a build from the command line",
].forEach((step, i) => {
  const y = 1.8 + i * 1.2;
  demo.addShape(pres.ShapeType.ellipse, { x: 0.6, y, w: 0.8, h: 0.8, fill: { color: NAVY }, line: { color: NAVY } });
  text(demo, String(i + 1), 0.6, y, 0.8, 0.8, { align: "center", valign: "middle", bold: true, color: WHITE, fontSize: 22 });
  text(demo, step, 1.7, y, 10.8, 0.8, { valign: "middle", fontSize: 22 });
});

// 12
const end = slide("A useful first check, not a proof of safety", "Close and take questions.", "DARK");
text(end, "Next", 0.6, 2.0, 4, 0.5, { color: AMBER, bold: true, fontSize: 22 });
end.addText(
  ["Read HTML templates", "Treat tool and library arguments as input", "Calibrate confidence", "Have people write and check the answer key"].map((item, i, all) => ({
    text: item,
    options: { bullet: true, breakLine: i < all.length - 1 },
  })),
  { x: 0.6, y: 2.7, w: 11, h: 3, fontSize: 22, color: WHITE, margin: 0, valign: "top", paraSpaceAfter: 16, isTextBox: true },
);

await pres.writeFile({ fileName: here("../delivery/presentation.pptx") });
// folder entries in the archive have stopped PowerPoint's cloud service from opening a file
execFileSync("zip", ["-dq", here("../delivery/presentation.pptx"), "*/"]);
console.log("built docs/delivery/presentation.pptx");
