import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import fs from "fs";
import path from "path";
import express from "express";
import axios from "axios";
import https from "https";
const app = express();
const ROOT = path.resolve("data");
const SLASHED = "/srv/data/";
const api = axios.create({});
`;
const rules = (body: string) =>
  analyze([
    f("a.js", `${PRELUDE}\napp.get("/", (req, res) => {\nconst x = req.query.x;\n${body}\n});`),
  ]).findings.map((finding) => finding.ruleId);

describe("path traversal and ssrf", () => {
  it.each([
    [
      "prefix check without a separator",
      "const p = path.resolve(ROOT, x);\nif (!p.startsWith(ROOT)) return;\nfs.readFileSync(p);",
    ],
    [
      "prefix check on an unnormalised path",
      "const p = ROOT + '/' + x;\nif (!p.startsWith(ROOT + path.sep)) return;\nfs.readFileSync(p);",
    ],
    ["joined path without a check", "fs.createReadStream(path.join(ROOT, x));"],
    ["write", "fs.writeFileSync(x, '');"],
    ["download", "res.download(x);"],
  ])("reports %s", (_name, body) => {
    expect(rules(body)).toEqual(["path-traversal"]);
  });

  it.each([
    [
      "a relative() check",
      "const p = path.resolve(ROOT, x);\nif (path.relative(ROOT, p).startsWith('..')) return;\nfs.readFileSync(p);",
    ],
    [
      "a relative() check through a variable",
      "const p = path.join(ROOT, x);\nconst rel = path.relative(ROOT, p);\nif (rel.startsWith('..')) return;\nfs.readFileSync(p);",
    ],
    [
      "a root that ends in a slash",
      "const p = path.join(SLASHED, x);\nif (!p.startsWith(SLASHED)) return;\nfs.readFileSync(p);",
    ],
    [
      "a root template",
      "const p = path.resolve(ROOT, x);\nif (p.startsWith(`${ROOT}/`)) fs.readFileSync(p);",
    ],
    ["sendFile inside a root", "res.sendFile(x, { root: ROOT });"],
    ["file contents, not the path", "fs.writeFileSync('log.txt', x);"],
  ])("ignores %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it.each([
    ["an axios config object", "axios({ url: x });"],
    ["an axios instance", "api.get(x);"],
    ["https.get", "https.get(x);"],
    ["a host taken from input", "fetch(`https://${x}/a`);"],
    ["a host suffix taken from input", "fetch('https://api.' + x);"],
  ])("reports %s", (_name, body) => {
    expect(rules(body)).toEqual(["ssrf"]);
  });

  it.each([
    ["a fixed host", 'fetch("https://api.test/u/" + x);'],
    ["input only in the body of a config object", 'axios({ url: "https://api.test/u", data: x });'],
    ["input only in the request body", 'axios.post("https://api.test/u", x);'],
  ])("ignores %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });
});
