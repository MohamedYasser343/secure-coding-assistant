/**
 * `node docs/report/build.ts`: report.md to docs/delivery/report.docx and report.pdf.
 * Figures of the evaluation come only from benchmarks/results, through {{table:name}} and
 * {{cell:table:row:column}}; a percentage or a count of the form 3/4 typed by hand stops the build.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const source = readFileSync(here("report.md"), "utf8");
const { tables } = JSON.parse(readFileSync(here("../../benchmarks/results/tables.json"), "utf8"));

// The check: nothing that reads like a measured figure may be typed outside a marker or a code block.
const prose = source.replace(/```[\s\S]*?```/g, "").replace(/\{\{[^}]*\}\}/g, "");
const typed = prose.match(/\d+(\.\d+)?\s*%|\b\d+\/\d+\b|\b\d+ of (the )?\d+\b/g);
if (typed) throw new Error(`figures typed by hand: ${typed.join(", ")}`);

const include = (file: string) => readFileSync(here(`../../${file}`), "utf8").trimEnd();

const filled = source
  .replace(/\{\{include:([^}#]+)(?:#([^}]+))?\}\}/g, (_, file: string, heading?: string) => {
    const text = include(file);
    if (!heading) return text;
    const table = text.slice(text.indexOf(heading)).split("\n");
    const start = table.findIndex((line) => line.startsWith("|"));
    const end = table.findIndex((line, i) => i > start && !line.startsWith("|"));
    return table.slice(start, end < 0 ? undefined : end).join("\n");
  })
  .replace(/\{\{table:([\w-]+)\}\}/g, (marker, name: string) => {
    const table = tables[name];
    if (!table) throw new Error(`no table: ${marker}`);
    const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
    return [row(table.head), row(table.head.map(() => "---")), ...table.rows.map(row)].join("\n");
  })
  .replace(/\{\{cell:([\w-]+):([^:}]+):([^}]+)\}\}/g, (marker, name: string, key: string, column: string) => {
    const table = tables[name];
    // the row is named by its first cells, joined by "+"
    const rows = table?.rows.filter((r: string[]) => key.split("+").every((part, i) => r[i] === part));
    const value = rows?.length === 1 ? rows[0][table.head.indexOf(column)] : undefined;
    if (value === undefined) throw new Error(`no single cell: ${marker}`);
    return value;
  });
const left = filled.match(/\{\{[^}]*\}\}/);
if (left) throw new Error(`unfilled marker: ${left[0]}`);

const WIDTH = 9026; // A4 with one inch margins, in twentieths of a point
const FONT = "Arial";
const MONO = "Courier New";

function runs(text: string, size?: number): TextRun[] {
  return text
    .replace(/\[([^\]\[]+)\]\((https?:[^)]+)\)/g, "$1")
    .split(/(`[^`]+`|\*\*[^*]+\*\*|\[\[OWNER:[^\]]*\]\])/)
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith("`")) return new TextRun({ text: part.slice(1, -1), font: MONO, size: (size ?? 22) - 2 });
      if (part.startsWith("**")) return new TextRun({ text: part.slice(2, -2), bold: true, size });
      if (part.startsWith("[[OWNER:"))
        return new TextRun({ text: `[${part.slice(8, -2).trim()}]`, highlight: "yellow", size });
      return new TextRun({ text: part, size });
    });
}

const cells = (line: string) =>
  line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));

/** Each column gets room for its longest word; what is left follows the longest text. */
function widths(rows: string[][], size: number): number[] {
  const columns = rows[0]!.map((_, i) => {
    const texts = rows.map((r) => (r[i] ?? "").replace(/\]\(https?:[^)]+\)|[[`*]/g, ""));
    const word = Math.max(...texts.flatMap((t) => t.split(/[\s,]+/).map((w) => w.length)));
    return { want: Math.min(Math.max(...texts.map((t) => t.length)), 60), min: word * size * 6 + 220 };
  });
  const spare = WIDTH - columns.reduce((n, c) => n + c.min, 0);
  if (spare < 0) throw new Error(`table too wide: ${rows[0]!.join(" | ")}`);
  const total = columns.reduce((n, c) => n + c.want, 0);
  const out = columns.map((c) => c.min + Math.floor((spare * c.want) / total));
  out[out.length - 1]! += WIDTH - out.reduce((n, w) => n + w, 0);
  return out;
}

function table(lines: string[]): Table {
  const rows = lines.filter((line) => !/^\|[\s:|-]+\|$/.test(line)).map(cells);
  const size = rows[0]!.length > 4 ? 16 : 19;
  const columnWidths = widths(rows, size);
  const border = { style: BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
  return new Table({
    width: { size: WIDTH, type: WidthType.DXA },
    columnWidths,
    borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    rows: rows.map(
      (row, r) =>
        new TableRow({
          tableHeader: r === 0,
          cantSplit: true,
          children: row.map(
            (cell, i) =>
              new TableCell({
                width: { size: columnWidths[i]!, type: WidthType.DXA },
                margins: { top: 50, bottom: 50, left: 90, right: 90 },
                ...(r === 0 ? { shading: { type: ShadingType.CLEAR, fill: "E8EEF5" } } : {}),
                children: [new Paragraph({ children: runs(r === 0 ? `**${cell}**` : cell, size) })],
              }),
          ),
        }),
    ),
  });
}

function image(path: string, caption: string): Paragraph[] {
  const data = readFileSync(here(path));
  const [w, h] = [data.readUInt32BE(16), data.readUInt32BE(20)];
  const width = Math.min(600, w);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 160 },
      children: [new ImageRun({ type: "png", data, transformation: { width, height: (h * width) / w } })],
    }),
    new Paragraph({ style: "caption", children: runs(caption, 18) }),
  ];
}

const LEVELS = [HeadingLevel.TITLE, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2];

function body(markdown: string): (Paragraph | Table)[] {
  const lines = markdown.split("\n");
  const out: (Paragraph | Table)[] = [];
  let lists = 0; // each numbered list starts again at 1
  const taking = (test: (line: string) => boolean) => {
    const taken: string[] = [];
    while (lines.length && test(lines[0]!)) taken.push(lines.shift()!);
    return taken;
  };
  while (lines.length) {
    const line = lines[0]!;
    if (!line.trim()) lines.shift();
    else if (line === "[pagebreak]") {
      lines.shift();
      out.push(new Paragraph({ children: [new PageBreak()] }));
    } else if (line === "[contents]") {
      lines.shift();
      out.push(
        ...markdown
          .split("\n")
          .filter((l) => l.startsWith("## ") && l !== "## Contents")
          .map((l) => new Paragraph({ children: runs(l.slice(3)), spacing: { after: 40 } })),
      );
    } else if (line.startsWith("```")) {
      lines.shift();
      const code = taking((l) => !l.startsWith("```"));
      lines.shift();
      out.push(
        ...code.map(
          (text, i) =>
            new Paragraph({
              style: "code",
              keepNext: i < code.length - 1,
              children: [new TextRun({ text })],
            }),
        ),
      );
    } else if (line.startsWith("|")) {
      out.push(table(taking((l) => l.startsWith("|"))), new Paragraph({ spacing: { after: 0 } }));
    } else if (line.startsWith("#")) {
      lines.shift();
      const [, marks, text] = /^(#+) (.*)$/.exec(line)!;
      out.push(new Paragraph({ heading: LEVELS[marks!.length - 1]!, children: runs(text!) }));
    } else if (line.startsWith("![")) {
      lines.shift();
      const [, caption, path] = /^!\[(.*)\]\((.*)\)$/.exec(line)!;
      out.push(...image(path!, caption!));
    } else if (/^(-|\d+\.) /.test(line)) {
      const numbered = !line.startsWith("-");
      if (line.startsWith("1. ")) lists++;
      lines.shift();
      const rest = taking((l) => l.startsWith("  ") && !!l.trim());
      const text = [line.replace(/^(-|\d+\.) /, ""), ...rest.map((l) => l.trim())].join(" ");
      out.push(new Paragraph({ numbering: { reference: numbered ? "numbers" : "bullets", level: 0, instance: numbered ? lists : 0 }, children: runs(text) }));
    } else {
      const text = taking((l) => !!l.trim() && !/^(```|\||#|!\[|- |\d+\. |\[pagebreak\]|\[contents\])/.test(l));
      out.push(new Paragraph({ children: runs(text.join(" ")) }));
    }
  }
  return out;
}

const list = (reference: string, format: (typeof LevelFormat)[keyof typeof LevelFormat], text: string) => ({
  reference,
  levels: [
    { level: 0, format, text, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } },
  ],
});
const heading = (size: number, before: number) => ({
  run: { font: FONT, size, bold: true, color: "1F3864" },
  paragraph: { spacing: { before, after: 120 }, keepNext: true },
});

const document = new Document({
  styles: {
    default: {
      document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { after: 120, line: 264, lineRule: "auto" } } },
      title: heading(40, 0),
      heading1: heading(30, 320),
      heading2: heading(24, 200),
    },
    paragraphStyles: [
      {
        id: "code",
        name: "code",
        basedOn: "Normal",
        run: { font: MONO, size: 16 },
        paragraph: { spacing: { after: 0, line: 240, lineRule: "auto" }, shading: { type: ShadingType.CLEAR, fill: "F2F2F2" } },
      },
      {
        id: "caption",
        name: "caption",
        basedOn: "Normal",
        run: { size: 18, italics: true, color: "595959" },
        paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 200 } },
      },
    ],
  },
  numbering: { config: [list("bullets", LevelFormat.BULLET, "•"), list("numbers", LevelFormat.DECIMAL, "%1.")] },
  sections: [
    {
      properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })],
            }),
          ],
        }),
      },
      children: body(filled),
    },
  ],
});

const delivery = here("../delivery");
mkdirSync(delivery, { recursive: true });
writeFileSync(`${delivery}/report.docx`, await Packer.toBuffer(document));
execFileSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", delivery, `${delivery}/report.docx`], {
  stdio: "ignore",
});
for (const [, field] of source.matchAll(/\[\[OWNER:([^\]]*)\]\]/g)) console.warn(`owner still to fill: ${field!.trim()}`);
console.log("built docs/delivery/report.docx and report.pdf");
