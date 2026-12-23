import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const scan = (code: string, path = "src/a.js") => analyze([f(path, code)]).findings;
const AWS = "AKIAIOSFODNN7EXAMPLE";

describe("hardcoded secrets", () => {
  it.each([
    ["a password property", 'export const db = { password: "Xk9!pLm2#qRs" };', "medium"],
    ["an env fallback", 'const jwtSecret = process.env.S || "d3v-fallback-key";', "medium"],
    [
      "a session secret",
      'import session from "express-session";\nsession({ secret: "keyboard cat" });',
      "high",
    ],
    [
      "a key held in a constant",
      'import jwt from "jsonwebtoken";\nconst K = "abc123def";\njwt.verify(t, K);',
      "high",
    ],
    [
      "a private key",
      "const pem = `-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun\n`;",
      "high",
    ],
  ])("reports %s", (_name, code, confidence) => {
    expect(scan(code).map((x) => [x.ruleId, x.confidence])).toEqual([["hardcoded-secret", confidence]]);
  });

  it.each([
    ["a placeholder", 'const password = "changeme";'],
    ["a template placeholder", 'const apiKey = "your-api-key-here";'],
    ["an environment read", "const password = process.env.PASSWORD;"],
    ["a field name", 'const passwordField = "password-input";'],
    ["a storage key", 'const TOKEN = "auth_token";'],
    ["a message", 'const passwordError = "The password is too short";'],
    ["a short value", 'const token = "abc";'],
    ["a header check", 'if (key.startsWith("-----BEGIN PRIVATE KEY-----")) {}'],
  ])("ignores %s", (_name, code) => {
    expect(scan(code)).toEqual([]);
  });

  it("applies only the known-format patterns in test files", () => {
    expect(scan('const password = "Xk9!pLm2#qRs";', "src/a.test.js")).toEqual([]);
    expect(scan(`const id = "${AWS}";`, "test/a.js")).toHaveLength(1);
  });

  it("never writes a secret into the result, even through another finding", () => {
    const code = `import { Pool } from "pg";\nconst pool = new Pool({ password: "Zz9-very-private" });\nexport function f(req) { pool.query(req.query.q + "${AWS}"); }`;
    const result = analyze([f("a.js", code)]);
    expect(result.findings.map((x) => x.ruleId).sort()).toEqual([
      "hardcoded-secret",
      "hardcoded-secret",
      "sql-injection",
    ]);
    const written = JSON.stringify(result);
    expect(written).not.toContain("very-private");
    expect(written).not.toContain(AWS);
    expect(written).toContain("AKIA****");
  });
});

describe("weak cryptography", () => {
  it.each([
    ["DES", 'import c from "crypto";\nc.createCipheriv("des-ede3-cbc", k, iv);', 327],
    [
      "a SHA-1 password hash held in a variable",
      'import c from "crypto";\nconst h = c.createHash("sha1");\nh.update(user.password);',
      916,
    ],
    ["a random session id", "session.id = Math.random().toString(16);", 338],
  ])("reports %s", (_name, code, cwe) => {
    expect(scan(code).map((x) => x.cwe)).toEqual([cwe]);
  });

  it.each([
    ["MD5 of file contents", 'import c from "crypto";\nc.createHash("md5").update(fileContents);'],
    ["SHA-256 of file contents", 'import c from "crypto";\nc.createHash("sha256").update(fileContents);'],
    ["a random colour", "const colour = Math.random() * 360;"],
  ])("ignores %s", (_name, code) => {
    expect(scan(code)).toEqual([]);
  });
});
