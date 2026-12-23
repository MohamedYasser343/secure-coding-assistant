import { readFile } from "node:fs/promises";
import path from "node:path";
import express from "express";

const app = express();
const ROOT = path.resolve("uploads");

app.get("/files", async (req, res) => {
  const file = path.join(ROOT, String(req.query.name));
  res.type("application/octet-stream").send(await readFile(file));
});
