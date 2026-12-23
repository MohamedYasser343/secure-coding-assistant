import express from "express";

const app = express();
const defaults = {};

function merge(target: any, source: any) {
  for (const key in source) {
    if (key === "__proto__" || key === "constructor") continue;
    if (typeof source[key] === "object") {
      if (!target[key]) target[key] = {};
      merge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

app.post("/profile", (req, res) => {
  res.json(merge(defaults, req.body));
});
