import express from "express";
import { Pool } from "pg";

const app = express();
const pool = new Pool();

app.post("/login", async (req, res) => {
  const email = req.body.email;
  const result = await pool.query("SELECT * FROM users WHERE email=$1", [email]);
  res.json(result.rows);
});
