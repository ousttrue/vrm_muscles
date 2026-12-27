import { describe, expect, it } from "vitest";
import { defaultProfile } from "../src/muscles";
import { mergePose, parsePoseText, type FullPose } from "../src/pose";
import { PRESETS } from "../src/ui/presets";

describe("presets", () => {
  for (const p of PRESETS) {
    it(`${p.name} parses without diagnostics`, () => {
      expect(parsePoseText(p.text).diagnostics).toEqual([]);
      expect(!!parsePoseText(p.text).pose.parts).toBe(!!p.partial);
    });
  }
  it("T-Pose is all zero", () => {
    expect(parsePoseText(PRESETS.find((p) => p.name === "T-Pose")!.text).pose.muscles).toEqual({});
  });

  const press = (base: FullPose, ...names: string[]) =>
    names.reduce((p, n) => mergePose(p, parsePoseText(PRESETS.find((x) => x.name === n)!.text).pose), base);
  const tpose: FullPose = { profile: defaultProfile.id, muscles: {} };

  it("partial presets stack on the current pose, and can be taken back", () => {
    const arms = press(tpose, "腕下ろし");
    const both = press(arms, "座り（脚だけ）", "グー（両手だけ）");
    expect(both.muscles).toMatchObject({ ...arms.muscles, "leftUpperLeg.flexion": 90, "rightIndexProximal.curl": 85 });
    expect(press(both, "グー（両手だけ）", "座り（脚だけ）")).toEqual(both);
    expect(press(both, "脚を戻す", "パー（両手だけ）")).toEqual(arms);
  });
});
