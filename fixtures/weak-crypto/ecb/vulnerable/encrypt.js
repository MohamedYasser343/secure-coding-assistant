import { createCipheriv } from "node:crypto";

export function encrypt(key, data) {
  const cipher = createCipheriv("aes-256-ecb", key, null);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}
