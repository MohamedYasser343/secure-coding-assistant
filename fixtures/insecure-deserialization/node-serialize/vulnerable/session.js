const express = require("express");
const serialize = require("node-serialize");
const app = express();

app.get("/", (req, res) => {
  const session = serialize.unserialize(Buffer.from(req.cookies.session, "base64").toString());
  res.json(session);
});
