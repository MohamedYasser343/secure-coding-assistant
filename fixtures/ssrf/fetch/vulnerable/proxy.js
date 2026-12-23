const express = require("express");
const app = express();

app.get("/preview", async (req, res) => {
  const page = await fetch(req.query.url);
  res.type("text/plain").send(await page.text());
});
