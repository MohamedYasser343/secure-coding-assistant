import type { Rule, SinkSpec } from "./types.ts";

const sql = (callee: string): SinkSpec => ({
  kind: "call",
  callee,
  args: [0],
  cwe: 89,
  severity: "critical",
});

export const sqlInjection: Rule = {
  id: "sql-injection",
  title: "SQL Injection",
  owasp: "A05:2025 Injection",
  detect: {
    kind: "taint",
    sinks: ["pg:Pool.query", "pg:Client.query", "pg:Pool.connect.query"].map(sql),
    sanitizers: [],
  },
  explain: {
    why: "User input becomes part of the SQL statement, so it can change what the statement does, not only the values in it.",
    attack:
      "Sending ' OR '1'='1' -- as the value makes a WHERE clause match every row, which can bypass a login or dump a table.",
    fix: "Send the SQL text and the values separately with a parameterised query. Never build SQL by concatenating input.",
    secureExample: 'await pool.query("SELECT * FROM users WHERE email = $1", [email]);',
  },
};
