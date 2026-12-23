import { describe, expect, it } from "vitest";
import { analyze } from "../src/index.ts";
import { loadFixtures } from "./fixtures.ts";

describe("fixtures", () => {
  for (const { ruleId, name, vulnerable, fixed } of loadFixtures()) {
    it(`${ruleId}/${name} vulnerable`, () => {
      expect(analyze(vulnerable).findings.map((finding) => finding.ruleId)).toContain(ruleId);
    });
    it(`${ruleId}/${name} fixed`, () => {
      const result = analyze(fixed);
      expect(result.skipped).toEqual([]);
      expect(result.findings).toEqual([]);
    });
  }
});
