const express = require("express");
const mysql = require("mysql2/promise");
const app = express();
const pool = mysql.createPool({ database: "shop" });

app.get("/products/:id", async (req, res) => {
  const [rows] = await pool.execute("SELECT * FROM products WHERE id = ?", [req.params.id]);
  res.json(rows);
});
