const express = require("express");
const app = express();
app.use(express.json());

app.post("/calc", (req, res) => {
  res.json({ result: JSON.parse(req.body.expression) });
});
