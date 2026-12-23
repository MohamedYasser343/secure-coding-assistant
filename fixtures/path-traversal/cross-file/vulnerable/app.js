const express = require("express");
const storage = require("./storage");
const app = express();

app.get("/doc", (req, res) => {
  res.type("text/plain").send(storage.read(req.query.name));
});
