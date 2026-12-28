import { describe, expect, it } from "vitest";
import { defaultProfile } from "../src/muscles";
import { parsePoseText, type FullPose } from "../src/pose";
import { applyPreset, PRESETS } from "../src/ui/presets";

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
    names.reduce((p, n) => applyPreset(p, PRESETS.find((x) => x.name === n)!).pose, base);
  const tpose: FullPose = { profile: defaultProfile.id, muscles: {} };

  it("T-Pose puts the root back too; the others keep it", () => {
    const moved: FullPose = { ...tpose, root: { position: [1, 2, 3], rotation: [0, 1, 0, 0] }, muscles: { "head.flexion": 10 } };
    for (const p of PRESETS) expect(press(moved, p.name).root, p.name).toEqual(p.name === "T-Pose" ? undefined : moved.root);
    expect(press(moved, "T-Pose")).toEqual(tpose);
  });

  it("partial presets stack on the current pose, and can be taken back", () => {
    const arms = press(tpose, "腕下ろし");
    const both = press(arms, "座り（脚だけ）", "グー（両手だけ）");
    expect(both.muscles).toMatchObject({ ...arms.muscles, "leftUpperLeg.flexion": 90, "rightIndexProximal.curl": 85 });
    expect(press(both, "グー（両手だけ）", "座り（脚だけ）")).toEqual(both);
    expect(press(both, "脚を戻す", "パー（両手だけ）")).toEqual(arms);
  });
});
