/** The compiler belongs in the worker only. Run after every build. */
import { readdirSync, readFileSync } from "node:fs";

/** A diagnostic key of the compiler; it survives minification. */
const MARKER = "Unterminated_string_literal_1002";
const assets = new URL("../dist/assets/", import.meta.url);
const scripts = readdirSync(assets).filter((name) => name.endsWith(".js"));
const holders = scripts.filter((name) => readFileSync(new URL(name, assets), "utf8").includes(MARKER));
const inUi = holders.filter((name) => !name.startsWith("engine.worker"));

if (inUi.length) throw new Error(`the compiler is in the UI bundle: ${inUi.join(", ")}`);
if (!holders.length) throw new Error("the compiler marker is nowhere: this check no longer checks anything");
