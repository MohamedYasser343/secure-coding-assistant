import axios from "axios";
import express from "express";

const app = express();

app.post("/webhook/test", async (req, res) => {
  const { callback } = req.body;
  await axios.post(callback, { ok: true });
  res.sendStatus(204);
});
