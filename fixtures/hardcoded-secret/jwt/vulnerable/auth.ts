import jwt from "jsonwebtoken";

export const issue = (id: string) => jwt.sign({ id }, "n7Qp-4vXz-91Lm-signing", { expiresIn: "1h" });
