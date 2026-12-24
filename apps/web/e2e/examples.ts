import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../fixtures", import.meta.url));

export const EXAMPLE_IDS = readdirSync(ROOT).flatMap((rule) =>
  readdirSync(`${ROOT}/${rule}`).map((name) => `${rule}/${name}`),
);
