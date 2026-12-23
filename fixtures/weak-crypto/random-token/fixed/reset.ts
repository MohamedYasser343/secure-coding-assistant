import { randomBytes } from "node:crypto";

export function createResetToken() {
  const token = randomBytes(32).toString("hex");
  return token;
}
