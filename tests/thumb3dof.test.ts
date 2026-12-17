import { describe, expect, it } from "vitest";
import {
  boneRotation,
  decomposeBone,
  defaultProfile as D,
  dot,
  length,
  quatApproxEqual,
  quatMirrorX,
  quatRotate,
  scale,
  sub,
  thumb3dofProfile as T,
  type Vec3,
} from "../src/muscles";

const S = Math.SQRT1_2;

describe("thumb3dof profile", () => {
  it("adds ThumbMetacarpal.twist on both sides, the rest as synkai.default/0.1", () => {
    expect(T.id).toBe("synkai.thumb3dof/0.1");
    expect(T.muscleNames.length).toBe(91);
    expect(T.muscleNames.filter((n) => !D.muscleMap.has(n))).toEqual(["leftThumbMetacarpal.twist", "rightThumbMetacarpal.twist"]);
    for (const m of D.muscleMap.values()) expect(T.muscleMap.get(m.name), m.name).toEqual(m);
    expect(T.bones.map((b) => b.bone)).toEqual(D.bones.map((b) => b.bone));
  });

  it("twist is the innermost muscle, about the thumb's long axis, ±45°", () => {
    const b = T.boneMap.get("leftThumbMetacarpal")!;
    expect(b.muscles.map((m) => m.movement)).toEqual(["spread", "curl", "twist"]);
    const tw = b.muscles[2]!;
    expect(tw.axis[0]).toBeCloseTo(S, 12);
    expect(tw.axis[1]).toBe(0);
    expect(tw.axis[2]).toBeCloseTo(S, 12);
    expect([tw.minDeg, tw.maxDeg]).toEqual([-45, 45]);
  });

  it("positive twist turns the pad toward the fingers (opposition), mirrored on the right", () => {
    const motion = (name: string, probe: Vec3): Vec3 => {
      const m = T.muscleMap.get(name)!;
      const d = sub(quatRotate(boneRotation(T.boneMap.get(m.bone)!, { [name]: 10 }), probe), probe);
      return scale(d, 1 / length(d));
    };
    // T-Pose: palm (and thumb pad) face down; the fingers lie toward t = (√½, 0, -√½) from the thumb
    expect(dot(motion("leftThumbMetacarpal.twist", [0, -1, 0]), [S, 0, -S])).toBeGreaterThan(0.95);
    expect(dot(motion("rightThumbMetacarpal.twist", [0, -1, 0]), [-S, 0, -S])).toBeGreaterThan(0.95);
  });

  it("same values on both sides give mirrored rotations", () => {
    const v = { spread: 25, curl: 30, twist: 40 };
    const vals = (side: string) =>
      Object.fromEntries(Object.entries(v).map(([k, x]) => [`${side}ThumbMetacarpal.${k}`, x]));
    const l = boneRotation(T.boneMap.get("leftThumbMetacarpal")!, vals("left"));
    const r = boneRotation(T.boneMap.get("rightThumbMetacarpal")!, vals("right"));
    expect(quatApproxEqual(r, quatMirrorX(l))).toBe(true);
  });

  it("a 3-DOF thumb rotation decomposes exactly; the 2-DOF thumb reports what it drops", () => {
    const vals = { "leftThumbMetacarpal.spread": 15, "leftThumbMetacarpal.curl": 35, "leftThumbMetacarpal.twist": 30 };
    const q = boneRotation(T.boneMap.get("leftThumbMetacarpal")!, vals);
    const r3 = decomposeBone(T.boneMap.get("leftThumbMetacarpal")!, q);
    for (const [k, x] of Object.entries(vals)) expect(r3.values[k]).toBeCloseTo(x, 6);
    expect(r3.residualDeg).toBeLessThan(1e-6);
    expect(decomposeBone(D.boneMap.get("leftThumbMetacarpal")!, q).residualDeg).toBeGreaterThan(10);
  });
});
