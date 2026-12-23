const express = require("express");
const { exec } = require("node:child_process");
const app = express();

app.get("/ping", (req, res) => {
  exec("ping -c 1 " + req.query.host, (error, out) => res.type("text/plain").end(out));
});
