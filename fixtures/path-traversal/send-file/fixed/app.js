const path = require("path");
const express = require("express");
const app = express();

app.get("/avatar/:file", (req, res) => {
  res.sendFile(path.join(__dirname, "avatars", path.basename(req.params.file)));
});
