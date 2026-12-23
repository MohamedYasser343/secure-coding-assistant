import jwt from "jsonwebtoken";

export const issue = (id: string) => jwt.sign({ id }, process.env.JWT_SECRET!, { expiresIn: "1h" });
