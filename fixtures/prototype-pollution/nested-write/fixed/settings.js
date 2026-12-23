const express = require("express");
const app = express();
const settings = {};

app.put("/settings", (req, res) => {
  const { section, key, value } = req.body;
  if (section === "__proto__" || section === "constructor" || section === "prototype") return res.sendStatus(400);
  settings[section][key] = value;
  res.sendStatus(204);
});
