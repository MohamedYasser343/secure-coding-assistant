import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import express from "express";
import { exec, spawn, spawnSync, execFile, execFileSync, fork } from "child_process";
import fs from "fs";
import path from "path";
const app = express();
const R = "/srv/files";
`;

const scan = (body: string, prelude = "") =>
  analyze([f("a.ts", `${PRELUDE}${prelude}\napp.get("/", async (req, res) => {\n${body}\n});\n`)]).findings;
/** The confidences of what is reported, or nothing. */
const found = (body: string, prelude = "") => scan(body, prelude).map((finding) => finding.confidence);

const reported = (cases: [name: string, body: string, prelude?: string][]) =>
  it.each(cases)("reports %s", (_name, body, prelude) => {
    expect(found(body, prelude).filter((confidence) => confidence !== "low")).not.toEqual([]);
  });
const quiet = (cases: [name: string, body: string, prelude?: string][]) =>
  it.each(cases)("stays quiet on %s", (_name, body, prelude) => {
    expect(found(body, prelude)).toEqual([]);
  });

describe("a path prefix that is only a root", () => {
  const read = (prefix: string) =>
    `const p = path.resolve(req.query.f);\nif (!p.startsWith(${prefix})) return;\nfs.readFileSync(p);`;
  reported([
    ["a slash", read('"/"')],
    ["the separator", read("path.sep")],
    ["a drive", read('"C:\\\\"')],
    ["a constant holding a slash", read("ROOT"), 'const ROOT = "/";'],
    ["a root built from parts", read('"" + path.sep')],
  ]);
  quiet([
    ["a directory", read('"/srv/files/"')],
    ["a directory and the separator", read("R + path.sep")],
    ["an unknown directory and the separator", read("process.cwd() + path.sep")],
  ]);
});

describe("a guard variable that is written again", () => {
  const allowed = (setup: string) => `${setup}\nif (!L.includes(req.query.x)) return;\nexec(req.query.x);`;
  const equals = (setup: string) => `${setup}\nif (req.query.x !== S) return;\nexec(req.query.x);`;
  const matches = (setup: string) => `${setup}\nif (!P.test(req.query.x)) return;\nexec(req.query.x);`;
  const prefixed = (setup: string) => `${setup}\nif (p.startsWith(R + path.sep)) fs.readFileSync(p);`;
  reported([
    ["a reassigned list", allowed('let L = ["a"];\nL = req.query.l;')],
    ["a list reassigned through an alias", allowed('let M = ["a"];\nM = req.query.l;\nconst L = M;')],
    ["a list reassigned by destructuring", allowed('let L = ["a"];\n({ l: L } = req.query);')],
    ["a list reassigned by a loop", allowed('let L = ["a"];\nfor (L of req.query.l) {}')],
    [
      "a module list reassigned by a function",
      allowed(""),
      'let L = ["a"];\nexport const set = (v) => { L = v; };',
    ],
    ["a var declared twice", allowed('var L = ["a"];\nvar L = req.query.l;')],
    ["a reassigned string", equals('let S = "a";\nS = req.query.s;')],
    ["an extended string", equals('let S = "a";\nS += req.query.s;')],
    ["a reassigned regex", matches("let P = /^[a-z]+$/;\nP = new RegExp(req.query.p);")],
    ["a reassigned path", prefixed('let p = path.resolve(R, "a");\np = req.query.f;')],
    [
      "a reassigned URL",
      'let u = new URL("https://a.example");\nu = req.query.u;\nif (u.host !== "a.example") return;\nres.redirect(u);',
    ],
  ]);
  quiet([
    ["a let list", allowed('let L = ["a"];')],
    ["a var string", equals('var S = "a";')],
    ["a let regex", matches("let P = /^[a-z]+$/;")],
    ["a let path", prefixed("let p = path.resolve(R, req.query.f);")],
  ]);
});

describe("an async guard", () => {
  const ASKS = 'async function ok(x) { return x === "a"; }';
  const ASSERTS = 'async function ok(x) { if (x !== "a") throw 1; }';
  const RUN = "exec(req.query.x);";
  reported([
    ["a test that is not awaited", `if (!ok(req.query.x)) return;\n${RUN}`, ASKS],
    ["an assertion that is not awaited", `ok(req.query.x);\n${RUN}`, ASSERTS],
    ["a predicate for filter", "exec([req.query.x].filter(ok)[0]);", ASKS],
    ["an inline predicate for filter", 'exec([req.query.x].filter(async (v) => v === "a")[0]);'],
  ]);
  quiet([
    ["an awaited test", `if (!(await ok(req.query.x))) return;\n${RUN}`, ASKS],
    ["an awaited assertion", `await (ok(req.query.x));\n${RUN}`, ASSERTS],
    [
      "a test returned by an async wrapper",
      `if (!(await both(req.query.x))) return;\n${RUN}`,
      `${ASKS}\nasync function both(x) { return ok(x); }`,
    ],
  ]);
});

describe("input that reaches a command without exec", () => {
  const X = "const x = req.query.x;\n";
  reported([
    ["a shell turned on in a variable", `${X}const o = { shell: true };\nspawn("ls " + x, o);`],
    ["a shell option in quotes", `${X}spawn("ls " + x, { "shell": true });`],
    ["a chosen program", `${X}spawn(x, ["-l"]);`],
    ["a chosen program, synchronously", `${X}spawnSync(x);`],
    ["a chosen file", `${X}execFile(x, []);`],
    ["a chosen file, synchronously", `${X}execFileSync(x);`],
    ["a chosen module to fork", `${X}fork(x);`],
  ]);
  quiet([
    ["a shell turned off in a variable", `${X}const o = { shell: false };\nspawn("ls", [x], o);`],
    ["arguments without a shell", `${X}execFile("ls", [x]);\nspawn("ls", [x], { cwd: "/srv" });`],
    ["arguments to a forked module", `${X}fork("./job.js", [x]);`],
    ["a program from an allowlist", `${X}if (!["ls", "du"].includes(x)) return;\nspawn(x);`],
  ]);
});

describe("Express request sources", () => {
  const run = (expression: string) => `exec(${expression});`;
  reported([
    ["req.url", run("req.url")],
    ["req.originalUrl", run("req.originalUrl")],
    ["req.path", run("req.path")],
    ["a destructured url", "const { url } = req;\nexec(url);"],
    ["req.file.originalname", run("req.file.originalname")],
    ["req.files", run("req.files[0].originalname")],
    ["req.get", run('req.get("x-a")')],
    ["req.header", run('req.header("x-a")')],
    ["req.param", run('req.param("a")')],
    ["a quoted part", run('req["body"].x')],
    ["a destructured quoted part", 'const { x } = req["body"];\nexec(x);'],
    ["a quoted key in a parameter pattern", "", 'app.get("/q", ({ "query": q }) => exec(q.a));'],
  ]);
  quiet([
    [
      "what the upload library chose",
      "fs.readFileSync(req.file.path);\nfs.unlinkSync(req.file.destination);",
    ],
    ["the size of an upload", run('"head -c " + req.file.size')],
    ["get on something else", 'const m = new Map();\nexec(m.get("a"));\nexec(app.get("env"));'],
    ["get on a property of the request", run('req.app.get("env")')],
    ["path and url of other objects", "const o = make();\nexec(o.path);\nexec(o.url);"],
  ]);
});

describe("what the server chose about an upload", () => {
  quiet([
    ["a path read through a variable", "const file = req.file;\nfs.readFileSync(file.path);"],
    ["a destructured path", "const { path: p } = req.file;\nfs.unlinkSync(p);"],
    ["the paths of several", "req.files.forEach((file) => fs.unlinkSync(file.path));"],
  ]);
  reported([["the name through a variable", "const file = req.file;\nfs.readFileSync(file.originalname);"]]);
});

describe("operations that keep the text of the input", () => {
  const X = "const x = String(req.query.x);\n";
  const run = (expression: string) => `${X}exec(${expression});`;
  const high = (name: string, expression: string): [string, string] => [name, run(expression)];
  it.each([
    ...["substr(1)", "trimStart()", "trimEnd()", "padStart(9)", "padEnd(9)", "at(0)", "charAt(0)"].map(
      (call) => high(call, `x.${call}`),
    ),
    ...["repeat(2)", "toLocaleLowerCase()", "toLocaleUpperCase()", "normalize()"].map((call) =>
      high(call, `x.${call}`),
    ),
    high("reverse()", '[x].reverse().join("")'),
    high("flat()", '[[x]].flat().join("")'),
    high("a padding taken from the input", '"ping ".padEnd(99, x)'),
    high("JSON.parse", "JSON.parse(x).cmd"),
    high("decodeURIComponent", "decodeURIComponent(x)"),
    high("decodeURI", "decodeURI(x)"),
    high("Buffer.from", "Buffer.from(x).toString()"),
    high("Buffer.from a decoding", 'Buffer.from(x, "base64").toString("utf8")'),
    high("Object.values", 'Object.values(req.query).join(" ")'),
    high("Object.keys", 'Object.keys(req.query).join(" ")'),
    high("Object.entries", "Object.entries(req.query)[0][1]"),
    high("String.raw", "String.raw`ping ${x}`"),
    high("a word replaced", 'x.replace("HOST", "")'),
    high("every word replaced", 'x.replaceAll("a b", "")'),
    high("a pattern of letters replaced", "x.replace(/foo\\s+bar/g, '')"),
    high("the first of a character replaced", 'x.replace(";", "")'),
    high("input put into a template", '"ping HOST".replace("HOST", x)'),
  ])("keeps confidence through %s", (_name, body) => {
    expect(found(body)).toEqual(["high"]);
  });

  it.each([
    ["an escaper of its own", 'x.replace(/</g, "&lt;")'],
    ["a class of characters removed", 'x.replace(/[;&|]/g, "")'],
    ["every one of a character", 'x.replaceAll(";", "")'],
    ["a replacement that is computed", "x.replace(/a/g, (m) => encode(m))"],
    ["a pattern that is not written out", 'x.replace(P, "")'],
    ["input in another encoding", 'Buffer.from(x).toString("base64")'],
  ])("stays unsure about %s", (_name, expression) => {
    expect(found(run(expression))).toEqual(["low"]);
  });

  it.each([
    ["an index into a list", run('["ls", "du"].at(x)')],
    ["a repeat count", run('"-".repeat(x)')],
    ["keys written out", 'exec(Object.keys({ a: req.query.x }).join(" "));'],
    ["keys of its own object", 'exec(Object.keys({ a: 1 }).join(" "));'],
    ["positions in a list", 'exec(Object.keys([req.query.x]).join(" "));'],
  ])("does not raise confidence for %s", (_name, body) => {
    expect(found(body).filter((confidence) => confidence !== "low")).toEqual([]);
  });
});

describe("callbacks that are given elements", () => {
  const X = "const list = [req.query.x];\n";
  reported([
    ...["some", "every", "find", "findIndex", "findLast", "findLastIndex"].map((method): [string, string] => [
      method,
      `${X}list.${method}((v) => exec(v));`,
    ]),
    ["both parameters of sort", `${X}list.sort((a, b) => exec(b));`],
    ["a named callback of some", `${X}list.some(run);`, "function run(v) { exec(v); }"],
    ["what find returns", `${X}exec(list.find((v) => v));`],
    ["what findLast returns", `${X}exec(list.findLast(Boolean));`],
    ["what sort returns", `${X}exec(list.sort()[0]);`],
    ["what sort with a comparator returns", `${X}exec(list.sort((a, b) => 0)[0]);`],
    ["a key of a request part", "for (const k in req.query) exec(k);"],
    ["a key spread from a request part", "for (const k in { ...req.body }) exec(k);"],
  ]);
  quiet([
    ["a test against a list", `if (["a"].some((v) => req.query.x.startsWith(v))) exec("ls");`],
    ["what find lets through an allowlist", `${X}exec(list.find((v) => ["a"].includes(v)));`],
    ["what some answers", `${X}exec("" + list.some((v) => v));`],
    ["what findIndex answers", `${X}exec("" + list.findIndex((v) => v));`],
    ["a query with a callback after it", `Model.find({ a: 1 }, (err, docs) => exec("ls"));`],
    ["an index of a list", `${X}for (const i in list) exec(i);`],
    ["keys written out", "for (const k in { a: req.query.x }) exec(k);"],
    ["keys of its own object", "const o = {};\no.a = req.query.x;\nfor (const k in o) exec(k);"],
  ]);
});

describe("a loop condition", () => {
  const X = "let x = req.query.x;\n";
  const ASK = '["a"].includes(x)';
  quiet([
    ["a while body", 'while (req.query.x === "a") { exec(req.query.x); }'],
    ["a for body", 'for (; req.query.x === "a"; ) { exec(req.query.x); }'],
    ["after a loop that ends when it holds", `${X}while (!${ASK}) x = next();\nexec(x);`],
    ["after a for loop", `${X}for (; !${ASK}; ) x = next();\nexec(x);`],
    ["after do-while", `${X}do { x = req.query.y; } while (!${ASK});\nexec(x);`],
    [
      "a do-while body after its first pass",
      'let x = "a";\ndo { exec(x); x = req.query.x; } while (x === "a");',
    ],
  ]);
  reported([
    ["a do-while body on its first pass", 'do { exec(req.query.x); } while (req.query.x === "a");'],
    ["after a break", `${X}while (!${ASK}) { if (req.query.y) break; x = next(x); }\nexec(x);`],
    [
      "after a break out of do-while",
      `${X}do { if (req.query.y) break; x = next(x); } while (!${ASK});\nexec(x);`,
    ],
    ["after a break out of a label", `${X}out: while (!${ASK}) { for (;;) break out; }\nexec(x);`],
    [
      "after a break out of the loop from a switch",
      `${X}out: while (!${ASK}) { switch (req.query.y) { default: break out; } }\nexec(x);`,
    ],
    ["after a loop that goes on while it holds", `${X}while (${ASK}) x = req.query.y;\nexec(x);`],
    ["after an endless loop", `${X}while (true) { if (next()) break; }\nexec(x);`],
    ["a body reached by continue", `${X}let y = "a";\nfor (; y; y = x) { exec(y); continue; }`],
  ]);
  it("still leaves a break from a switch inside the loop", () => {
    expect(
      found(`${X}while (!${ASK}) { switch (x) { default: break; } x = req.query.y; }\nexec(x);`),
    ).toEqual([]);
  });
});

describe("a return outside any function", () => {
  it("does not stop the file being analysed", () => {
    const code = `${PRELUDE}
app.get("/", (req) => exec(req.query.x));
async function main() {}
if (R) return main();
`;
    const result = analyze([f("a.js", code)]);
    expect(result.findings).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });
});

describe("what the client said about an upload, held elsewhere", () => {
  const FILE = "const file = req.file;\n";
  const DROP = "function drop(file) { fs.unlinkSync(file.path); }";
  reported([
    [
      "a property of another object",
      "const o = { filename: req.file.originalname };\nfs.readFileSync(o.filename);",
    ],
    [
      "a path built from the name",
      `${FILE}const o = { path: "up/" + file.originalname };\nfs.readFileSync(o.path);`,
    ],
    ["a path handed to a helper", "drop({ path: req.body.p });", DROP],
    [
      "the name handed to a helper",
      "read(req.file);",
      "function read(file) { fs.readFileSync(file.originalname); }",
    ],
    [
      "a name stored under filename",
      `let filename;\n({ originalname: filename } = req.file);\nfs.readFileSync(filename);`,
    ],
  ]);
  quiet([
    ["a path read with brackets", `${FILE}fs.unlinkSync(file["path"]);`],
    ["a path read by a helper", "drop(req.file);", DROP],
    [
      "a path returned by a helper",
      "fs.unlinkSync(where(req.file));",
      "function where(file) { return file.path; }",
    ],
    ["a program that starts itself", "spawn(process.argv[0], [process.argv[1]]);"],
  ]);
});
