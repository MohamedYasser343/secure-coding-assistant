const express = require("express");
const { Pool } = require("pg");
const app = express();
const pool = new Pool();

app.get("/users", async (req, res) => {
  const column = req.query.sort;
  res.json(await pool.query(`SELECT * FROM users ORDER BY ${column}`));
});
