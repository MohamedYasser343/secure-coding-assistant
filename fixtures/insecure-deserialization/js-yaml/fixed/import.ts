import express from "express";
import yaml from "js-yaml";

const app = express();

app.post("/import", (req, res) => {
  res.json(yaml.safeLoad(req.body.document));
});
