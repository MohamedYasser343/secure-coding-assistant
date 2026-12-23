import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { handler } from "./helpers.ts";

const PRELUDE = `
import escapeHtml from "escape-html";
const ALLOWED = ["a", "b"];
const KNOWN = new Set(["a"]);
const TABLES = { a: "users" };
`;
const scan = (body: string) => analyze([handler(`let x = req.query.x;\n${body}`, PRELUDE)]).findings;

describe("guards and sanitizers", () => {
  it.each([
    ["allowlist early return", "if (!ALLOWED.includes(x)) return res.sendStatus(400);\npool.query(x);"],
    ["set membership", "if (!KNOWN.has(x)) throw new Error();\npool.query(x);"],
    ["own-key lookup", "if (!Object.hasOwn(TABLES, x)) return;\npool.query(x);"],
    ["literal comparison, either of two", 'if (x === "a" || x === "b") { pool.query(x); }'],
    ["anchored regex around the sink", "if (/^[a-z0-9_]+$/i.test(x)) { pool.query(x); }"],
    ["guard in a conditional expression", 'pool.query(ALLOWED.includes(x) ? x : "a");'],
    ["guard before &&", "ALLOWED.includes(x) && pool.query(x);"],
    ["guard joined with another check", "if (!x || !ALLOWED.includes(x)) return;\npool.query(x);"],
    [
      "guard on the request property itself",
      "if (!ALLOWED.includes(req.query.y)) return;\npool.query(req.query.y);",
    ],
    ["process.exit", "if (!ALLOWED.includes(x)) process.exit(1);\npool.query(x);"],
    ["numeric cast", "pool.query(`limit ${Number(x)}`);"],
  ])("clears taint: %s", (_name, body) => {
    expect(scan(body)).toEqual([]);
  });

  it.each([
    ["a guard that only logs", 'if (!ALLOWED.includes(x)) console.log("bad");\npool.query(x);'],
    ["a typeof check", 'if (typeof x !== "string") return;\npool.query(x);'],
    ["an HTML escaper", "x = escapeHtml(x);\npool.query(x);"],
    ["an unanchored regex", "if (!/.*/.test(x)) return;\npool.query(x);"],
    ["a regex with a wildcard", "if (!/^a.*$/.test(x)) return;\npool.query(x);"],
    ["a negated character class", "if (!/^[^<]+$/.test(x)) return;\npool.query(x);"],
    ["the failing side of an allowlist", "if (!ALLOWED.includes(x)) { pool.query(x); }"],
    [
      "a list that is not constant",
      "const list = [req.query.z];\nif (!list.includes(x)) return;\npool.query(x);",
    ],
    ["an alternative that skips the check", "if (ALLOWED.includes(x) || req.query.force) { pool.query(x); }"],
  ])("still reports: %s", (_name, body) => {
    expect(scan(body)).toHaveLength(1);
  });
});
