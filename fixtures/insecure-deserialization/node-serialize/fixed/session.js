const express = require("express");
const app = express();

app.get("/", (req, res) => {
  const session = JSON.parse(Buffer.from(req.cookies.session, "base64").toString());
  res.json(session);
});
