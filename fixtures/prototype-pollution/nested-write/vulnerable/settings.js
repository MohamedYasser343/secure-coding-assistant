const express = require("express");
const app = express();
const settings = {};

app.put("/settings", (req, res) => {
  const { section, key, value } = req.body;
  settings[section][key] = value;
  res.sendStatus(204);
});
