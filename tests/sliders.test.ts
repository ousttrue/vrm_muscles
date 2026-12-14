import { describe, expect, it } from "vitest";
import { defaultProfile as P } from "../src/muscles";
import { boneRegion } from "../src/ui/muscleSliders";

describe("slider groups", () => {
  it("puts every bone into trunk / arm / fingers / leg", () => {
    const count = (region: string, side: string) =>
      P.bones.filter((b) => boneRegion(b.bone) === region && b.side === side).length;
    expect(count("trunk", "center")).toBe(5);
    for (const side of ["left", "right"]) {
      expect(count("arm", side)).toBe(4); // Shoulder, UpperArm, LowerArm, Hand
      expect(count("fingers", side)).toBe(15);
      expect(count("leg", side)).toBe(4); // UpperLeg, LowerLeg, Foot, Toes
    }
    expect(P.bones.length).toBe(5 + 2 * (4 + 15 + 4));
  });
});
