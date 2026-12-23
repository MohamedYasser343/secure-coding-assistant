import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { f } from "./helpers.ts";

const PRELUDE = `
import express from "express";
const app = express();
const HOSTS = ["a.com"];
`;
const route = (body: string) =>
  analyze([f("a.js", `${PRELUDE}\napp.get("/", (req, res) => {\nconst x = req.query.x;\n${body}\n});`)])
    .findings;
const rules = (body: string) => route(body).map((finding) => finding.ruleId);

describe("xss and open redirect", () => {
  it.each([
    ["send after status", "res.status(400).send(`<p>${x}</p>`);", "xss"],
    ["send of a bare parameter", "res.send(x);", "xss"],
    ["insertAdjacentHTML", 'document.body.insertAdjacentHTML("beforeend", x);', "xss"],
    ["document.write", "document.write(x);", "xss"],
    ["outerHTML +=", "el.outerHTML += x;", "xss"],
    ["location assignment", "window.location = x;", "open-redirect"],
    ["location.href assignment", "location.href = x;", "open-redirect"],
    ["location.replace", "location.replace(x);", "open-redirect"],
    ["only a leading slash checked", 'if (!x.startsWith("/")) return;\nres.redirect(x);', "open-redirect"],
    ["a bare slash prefix", 'res.redirect("/" + x);', "open-redirect"],
    ["a protocol prefix without a host", "res.redirect(`https://${x}`);", "open-redirect"],
  ])("reports %s", (_name, body, rule) => {
    expect(rules(body)).toEqual([rule]);
  });

  it.each([
    ["an object response", "res.send({ q: x });"],
    ["an object held in a variable", "const out = { q: x };\nres.send(out);"],
    ["the parsed body object", "res.send(req.body);"],
    ["json", "res.json(x);"],
    ["a plain-text response", 'res.type("text/plain").send(x);'],
    ["a fixed path prefix", "res.redirect(`/users/${x}`);"],
    ["a fixed host prefix", 'res.redirect("https://a.com/s?q=" + x);'],
    ["a hostname comparison", 'if (new URL(x).hostname !== "a.com") return;\nres.redirect(x);'],
    [
      "both slash checks in one condition",
      'if (x.startsWith("/") && !x.startsWith("//") && !x.includes("\\\\")) res.redirect(x);',
    ],
  ])("ignores %s", (_name, body) => {
    expect(rules(body)).toEqual([]);
  });

  it("is medium confidence when only the name says it is the response", () => {
    const code = "export function show(req, res) { res.send(`<b>${req.query.a}</b>`); }";
    expect(analyze([f("a.js", code)]).findings[0]!.confidence).toBe("medium");
  });

  it("follows Angular subscriptions and paramMap reads", () => {
    const code = `
      import { inject } from "@angular/core";
      import { ActivatedRoute } from "@angular/router";
      export class C {
        route = inject(ActivatedRoute);
        go() {
          this.route.queryParams.subscribe((params) => { el.innerHTML = params.q; });
          el.innerHTML = this.route.snapshot.queryParamMap.get("q");
        }
      }`;
    expect(analyze([f("a.ts", code)]).findings.map((finding) => finding.line)).toEqual([7, 8]);
  });
});
