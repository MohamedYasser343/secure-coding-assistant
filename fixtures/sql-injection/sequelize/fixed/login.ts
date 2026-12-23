import express from "express";
import { sequelize } from "./db";

export const router = express.Router();

router.post("/login", async (req, res) => {
  const [users] = await sequelize.query("SELECT * FROM users WHERE email = :email", { replacements: { email: req.body.email } });
  res.json(users);
});
