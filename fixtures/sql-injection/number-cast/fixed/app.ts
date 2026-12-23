import express from "express";
import { Client } from "pg";

const app = express();
const db = new Client();

app.get("/items", async (req, res) => {
  const limit = Number.parseInt(String(req.query.limit), 10) || 10;
  res.json(await db.query(`SELECT * FROM items LIMIT ${limit}`));
});
