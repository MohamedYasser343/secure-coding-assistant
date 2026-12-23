const express = require("express");
const app = express();
const HOSTS = ["example.com", "docs.example.com"];

app.get("/go", (req, res) => {
  const target = new URL(req.query.next, "https://example.com");
  if (!HOSTS.includes(target.hostname)) return res.status(400).end();
  res.redirect(target.href);
});
