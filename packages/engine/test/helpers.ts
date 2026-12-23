import type { SourceFile } from "../src/index.ts";

export const f = (path: string, content: string): SourceFile => ({ path, content });

export const APP = `
import express from "express";
import { Pool } from "pg";
const app = express();
const pool = new Pool();
`;

/** An Express POST handler around `body`, with `pool` from pg in scope. */
export const handler = (body: string, prelude = "") =>
  f("app.ts", `${APP}${prelude}\napp.post("/x", async (req, res) => {\n${body}\n});\n`);
