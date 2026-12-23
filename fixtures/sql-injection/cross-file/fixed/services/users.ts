import { run } from "../db";

export function findUser(name: string) {
  return run("SELECT * FROM users WHERE name = $1", [name]);
}
