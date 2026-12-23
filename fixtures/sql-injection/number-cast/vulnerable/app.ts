import express from "express";
import { Client } from "pg";

const app = express();
const db = new Client();

app.get("/items", async (req, res) => {
  const limit = req.query.limit;
  res.json(await db.query(`SELECT * FROM items LIMIT ${limit}`));
});
