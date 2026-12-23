import express from "express";
const app = express();

app.post("/login", (req, res) => {
  const next = String(req.body.next);
  res.redirect(302, next);
});
