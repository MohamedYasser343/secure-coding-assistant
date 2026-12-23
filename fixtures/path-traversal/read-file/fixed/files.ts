import { readFile } from "node:fs/promises";
import path from "node:path";
import express from "express";

const app = express();
const ROOT = path.resolve("uploads");

app.get("/files", async (req, res) => {
  const file = path.resolve(ROOT, String(req.query.name));
  if (!file.startsWith(ROOT + path.sep)) return res.status(400).end();
  res.type("application/octet-stream").send(await readFile(file));
});
