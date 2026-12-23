const express = require("express");
const app = express();
const HOSTS = ["images.example.com"];

app.get("/preview", async (req, res) => {
  const url = new URL(req.query.url);
  if (url.protocol !== "https:" || !HOSTS.includes(url.hostname)) return res.status(400).end();
  const page = await fetch(url);
  res.type("text/plain").send(await page.text());
});
