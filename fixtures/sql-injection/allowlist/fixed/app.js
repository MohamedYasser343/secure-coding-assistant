const express = require("express");
const { Pool } = require("pg");
const app = express();
const pool = new Pool();
const COLUMNS = ["name", "created_at"];

app.get("/users", async (req, res) => {
  const column = req.query.sort;
  if (!COLUMNS.includes(column)) return res.status(400).end();
  res.json(await pool.query(`SELECT * FROM users ORDER BY ${column}`));
});
