import express from "express";
import { findUser } from "../services/users";

export const router = express.Router();

router.get("/users", async (req, res) => {
  res.json(await findUser(String(req.query.name)));
});
