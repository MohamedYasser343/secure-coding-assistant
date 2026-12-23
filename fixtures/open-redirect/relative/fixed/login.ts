import express from "express";
const app = express();

app.post("/login", (req, res) => {
  const next = String(req.body.next);
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return res.redirect("/home");
  res.redirect(302, next);
});
