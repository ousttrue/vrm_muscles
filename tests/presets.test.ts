import { describe, expect, it } from "vitest";
import { parsePoseText } from "../src/pose";
import { PRESETS } from "../src/ui/presets";

describe("presets", () => {
  for (const p of PRESETS) {
    it(`${p.name} parses without diagnostics`, () => {
      expect(parsePoseText(p.text).diagnostics).toEqual([]);
    });
  }
  it("T-Pose is all zero", () => {
    expect(parsePoseText(PRESETS.find((p) => p.name === "T-Pose")!.text).pose.muscles).toEqual({});
  });
});
