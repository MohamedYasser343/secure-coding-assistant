const express = require("express");
const { execFile } = require("node:child_process");
const app = express();

app.get("/ping", (req, res) => {
  execFile("ping", ["-c", "1", req.query.host], (error, out) => res.type("text/plain").end(out));
});
