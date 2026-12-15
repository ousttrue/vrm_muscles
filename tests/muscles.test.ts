import { describe, expect, it } from "vitest";
import profileJson from "../src/profile/synkai.default-0.1.json";
import {
  applyOverrides,
  boneRotation,
  clampDeg,
  decomposeBone,
  defaultProfile as P,
  degToNormalized,
  DEG2RAD,
  dot,
  length,
  normalizedToDeg,
  poseRotations,
  quatAngleRad,
  quatApproxEqual,
  quatConjugate,
  quatFromAxisAngleRad,
  quatMirrorX,
  quatMul,
  quatRotate,
  ringAxisInParent,
  scale,
  sub,
  type BoneDef,
  type MuscleValues,
  type Quat,
  type Vec3,
} from "../src/muscles";

const bone = (name: string): BoneDef => {
  const b = P.boneMap.get(name);
  if (!b) throw new Error(`missing bone ${name}`);
  return b;
};

// Deterministic PRNG so failures are reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomValues(r: () => number, names: readonly string[]): Record<string, number> {
  const v: Record<string, number> = {};
  for (const n of names) {
    const m = P.muscleMap.get(n)!;
    v[n] = m.minDeg + (m.maxDeg - m.minDeg) * r();
  }
  return v;
}

describe("profile", () => {
  it("has 89 muscles: 15 midline, 37 per side", () => {
    const count = (side: string) => P.bones.filter((b) => b.side === side).reduce((n, b) => n + b.muscles.length, 0);
    expect(P.muscleNames.length).toBe(89);
    expect(count("center")).toBe(15);
    expect(count("left")).toBe(37);
    expect(count("right")).toBe(37);
  });

  it("does not hard-code right side in the JSON", () => {
    for (const b of profileJson.bones) expect(b.bone.startsWith("right")).toBe(false);
  });

  it("derives right axes as (x, -y, -z) of left", () => {
    for (const b of P.bones.filter((b) => b.side === "left")) {
      const rb = bone(b.bone.replace(/^left/, "right"));
      b.muscles.forEach((m, i) => {
        const rm = rb.muscles[i]!;
        expect(rm.movement).toBe(m.movement);
        expect(rm.axis).toEqual([m.axis[0], 0 - m.axis[1], 0 - m.axis[2]]);
        expect([rm.minDeg, rm.maxDeg]).toEqual([m.minDeg, m.maxDeg]);
      });
    }
  });

  it("has unit axes and min <= 0 <= max everywhere", () => {
    for (const m of P.muscleMap.values()) {
      expect(length(m.axis)).toBeCloseTo(1, 12);
      expect(m.minDeg).toBeLessThanOrEqual(0);
      expect(m.maxDeg).toBeGreaterThanOrEqual(0);
    }
  });

  it("has no muscles for hips, eyes or jaw", () => {
    for (const b of ["hips", "leftEye", "rightEye", "jaw"]) expect(P.boneMap.has(b)).toBe(false);
  });
});

describe("composition", () => {
  it("all muscles 0 -> every bone is identity (T-Pose)", () => {
    for (const q of poseRotations(P, {}).values()) expect(quatApproxEqual(q, [0, 0, 0, 1])).toBe(true);
    const zeros = Object.fromEntries(P.muscleNames.map((n) => [n, 0]));
    for (const q of poseRotations(P, zeros).values()) expect(quatApproxEqual(q, [0, 0, 0, 1])).toBe(true);
  });

  it("multiplies outer -> inner: q = Q(a1,θ1) Q(a2,θ2) Q(a3,θ3)", () => {
    const b = bone("leftUpperArm");
    const v = { "leftUpperArm.abduction": 30, "leftUpperArm.flexion": 40, "leftUpperArm.twist": 50 };
    const expected = quatMul(
      quatMul(quatFromAxisAngleRad([0, 0, 1], 30 * DEG2RAD), quatFromAxisAngleRad([0, -1, 0], 40 * DEG2RAD)),
      quatFromAxisAngleRad([1, 0, 0], 50 * DEG2RAD),
    );
    expect(quatApproxEqual(boneRotation(b, v), expected)).toBe(true);
  });

  it("inner muscles rotate about axes carried by the outer ones (intrinsic)", () => {
    const b = bone("leftUpperArm");
    const v = { "leftUpperArm.abduction": 90 };
    // flexion axis -Y, rotated 90° about +Z, becomes +X
    const a2 = ringAxisInParent(b, v, 1);
    expect(a2[0]).toBeCloseTo(1, 12);
    expect(a2[1]).toBeCloseTo(0, 12);
    expect(a2[2]).toBeCloseTo(0, 12);
    // the outer ring is fixed to the parent
    expect(ringAxisInParent(b, { "leftUpperArm.abduction": 90, "leftUpperArm.flexion": 45 }, 0)).toEqual([0, 0, 1]);
    // Q1 Q2 == Q(a2', θ2) Q1, i.e. θ2 rotates about the carried axis
    const v2 = { "leftUpperArm.abduction": 90, "leftUpperArm.flexion": 30 };
    const extrinsic = quatMul(quatFromAxisAngleRad(a2, 30 * DEG2RAD), quatFromAxisAngleRad([0, 0, 1], 90 * DEG2RAD));
    expect(quatApproxEqual(boneRotation(b, v2), extrinsic)).toBe(true);
  });

  it("ignores filtered (disabled) muscles", () => {
    const b = bone("leftUpperArm");
    const q = boneRotation(b, { "leftUpperArm.abduction": 30 }, (n) => n !== "leftUpperArm.abduction");
    expect(quatApproxEqual(q, [0, 0, 0, 1])).toBe(true);
  });
});

describe("left/right mirror", () => {
  it("same values on both sides give mirrored rotations", () => {
    const r = rng(1);
    for (let iter = 0; iter < 50; iter++) {
      for (const lb of P.bones.filter((b) => b.side === "left")) {
        const rb = bone(lb.bone.replace(/^left/, "right"));
        const lv = randomValues(
          r,
          lb.muscles.map((m) => m.name),
        );
        const rv: Record<string, number> = {};
        rb.muscles.forEach((m, i) => (rv[m.name] = lv[lb.muscles[i]!.name]!));
        expect(quatApproxEqual(boneRotation(rb, rv), quatMirrorX(boneRotation(lb, lv)))).toBe(true);
      }
    }
  });
});

describe("signs: positive values move in the table's direction", () => {
  const S = Math.SQRT1_2;
  const thumb: Vec3 = [S, 0, S];
  const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
  const nX: Vec3 = [-1, 0, 0], nY: Vec3 = [0, -1, 0], nZ: Vec3 = [0, 0, -1];
  // [muscle (midline or left), probe vector in T-Pose, expected direction of motion]
  const cases: Array<[string, Vec3, Vec3]> = [];
  for (const b of ["spine", "chest", "upperChest", "neck", "head"]) {
    cases.push([`${b}.flexion`, Y, Z]); // bend forward / look down
    cases.push([`${b}.lateral`, Y, X]); // bend to model's left
    cases.push([`${b}.rotation`, Z, X]); // turn to model's left
  }
  cases.push(
    ["leftShoulder.elevation", X, Y],
    ["leftShoulder.protraction", X, Z],
    ["leftUpperArm.abduction", X, Y],
    ["leftUpperArm.flexion", X, Z],
    ["leftUpperArm.twist", Z, nY], // internal rotation: front of arm turns down
    ["leftLowerArm.flexion", X, Z],
    ["leftLowerArm.twist", Z, nY], // pronation: thumb down
    ["leftHand.flexion", X, nY], // palm side (palm faces down in T-Pose)
    ["leftHand.deviation", X, Z], // thumb side
    ["leftIndexProximal.spread", X, Z],
    ["leftMiddleProximal.spread", X, Z], // middle: positive = thumb side
    ["leftRingProximal.spread", X, nZ],
    ["leftLittleProximal.spread", X, nZ],
    ["leftThumbMetacarpal.spread", thumb, [-S, 0, S]], // away from index
    ["leftThumbMetacarpal.curl", thumb, nY],
    ["leftThumbProximal.curl", thumb, nY],
    ["leftThumbDistal.curl", thumb, nY],
    ["leftUpperLeg.flexion", nY, Z], // leg forward
    ["leftUpperLeg.abduction", nY, X], // leg outward
    ["leftUpperLeg.twist", Z, nX], // toes inward
    ["leftLowerLeg.flexion", nY, nZ], // knee bends backward
    ["leftLowerLeg.twist", Z, nX],
    ["leftFoot.dorsiflexion", Z, Y], // toes up
    ["leftFoot.inversion", nY, nX], // sole turns inward
    ["leftToes.flexion", Z, nY],
  );
  for (const f of ["Index", "Middle", "Ring", "Little"]) {
    cases.push([`left${f}Proximal.curl`, X, nY], [`left${f}Intermediate.curl`, X, nY], [`left${f}Distal.curl`, X, nY]);
  }

  const motionDir = (name: string, probe: Vec3): Vec3 => {
    const m = P.muscleMap.get(name);
    if (!m) throw new Error(`unknown muscle ${name}`);
    const q = boneRotation(bone(m.bone), { [name]: 10 });
    const d = sub(quatRotate(q, probe), probe);
    return scale(d, 1 / length(d));
  };
  const mirror = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

  it("covers every muscle", () => {
    const covered = new Set(cases.map((c) => c[0]));
    for (const m of P.muscleMap.values()) {
      if (m.bone.startsWith("right")) continue;
      expect(covered.has(m.name), m.name).toBe(true);
    }
  });

  for (const [name, probe, expected] of cases) {
    it(name, () => {
      expect(dot(motionDir(name, probe), expected)).toBeGreaterThan(0.95);
      if (name.startsWith("left")) {
        const rname = name.replace(/^left/, "right");
        expect(dot(motionDir(rname, mirror(probe)), mirror(expected)), rname).toBeGreaterThan(0.95);
      }
    });
  }
});

describe("normalized <-> degrees", () => {
  const lim = { minDeg: -85, maxDeg: 90 };
  it("maps n >= 0 to n*max and n < 0 to n*(-min)", () => {
    expect(normalizedToDeg(1, lim)).toBe(90);
    expect(normalizedToDeg(-1, lim)).toBe(-85);
    expect(normalizedToDeg(0.5, lim)).toBe(45);
    expect(normalizedToDeg(-0.5, lim)).toBe(-42.5);
    expect(normalizedToDeg(0, lim)).toBe(0);
  });
  it("round-trips", () => {
    for (let n = -1; n <= 1; n += 0.125) expect(degToNormalized(normalizedToDeg(n, lim), lim)).toBeCloseTo(n, 12);
    for (let d = -85; d <= 90; d += 5) expect(normalizedToDeg(degToNormalized(d, lim), lim)).toBeCloseTo(d, 12);
  });
  it("keeps a zero-limit side fixed", () => {
    const knee = { minDeg: 0, maxDeg: 150 };
    expect(normalizedToDeg(-1, knee)).toBe(0);
    expect(normalizedToDeg(-0.3, knee)).toBe(0);
    expect(degToNormalized(-20, knee)).toBe(0);
    const zmax = { minDeg: -30, maxDeg: 0 };
    expect(normalizedToDeg(1, zmax)).toBe(0);
    expect(degToNormalized(20, zmax)).toBe(0);
  });
  it("clamps out-of-range input", () => {
    expect(clampDeg(200, lim)).toBe(90);
    expect(clampDeg(-200, lim)).toBe(-85);
    expect(clampDeg(10, lim)).toBe(10);
    expect(normalizedToDeg(3, lim)).toBe(90);
    expect(degToNormalized(500, lim)).toBe(1);
  });
});

describe("model overrides", () => {
  it("applies limits, disabled and missing bones; warns on unknown names", () => {
    const present = new Set(P.bones.map((b) => b.bone).filter((b) => b !== "upperChest"));
    const e = applyOverrides(P, {
      limits: { "leftUpperArm.abduction": { min: -75, max: 90 }, "nope.x": { min: -1, max: 1 } },
      disabled: ["leftToes.flexion"],
      presentBones: present,
    });
    expect(e.limits.get("leftUpperArm.abduction")).toEqual({ minDeg: -75, maxDeg: 90 });
    expect(e.limits.get("rightUpperArm.abduction")).toEqual({ minDeg: -85, maxDeg: 90 });
    expect(e.limits.has("leftToes.flexion")).toBe(false);
    expect(e.limits.has("rightToes.flexion")).toBe(true);
    expect(e.limits.has("upperChest.flexion")).toBe(false);
    expect(e.warnings.some((w) => w.includes("nope.x"))).toBe(true);
  });
  it("rejects limits that do not contain 0", () => {
    const e = applyOverrides(P, { limits: { "leftUpperArm.abduction": { min: 10, max: 90 } } });
    expect(e.limits.get("leftUpperArm.abduction")).toEqual({ minDeg: -85, maxDeg: 90 });
    expect(e.warnings.length).toBe(1);
  });
});

describe("quaternion -> muscles", () => {
  const r = rng(42);
  const closeValues = (a: MuscleValues, b: MuscleValues) => {
    for (const k of Object.keys(b)) expect(a[k], k).toBeCloseTo(b[k]!, 7);
  };

  it("round-trips exactly for 3-DoF bones (within range, away from gimbal lock)", () => {
    for (const b of P.bones.filter((b) => b.muscles.length === 3)) {
      for (let i = 0; i < 100; i++) {
        const v = randomValues(
          r,
          b.muscles.map((m) => m.name),
        );
        if (b.bone.endsWith("UpperArm") && Math.abs(Math.abs(v[`${b.bone}.flexion`]!) - 90) < 1) continue;
        const res = decomposeBone(b, boneRotation(b, v));
        closeValues(res.values, v);
        expect(res.residualDeg).toBeLessThan(1e-6);
      }
    }
  });

  it("round-trips for 1- and 2-DoF bones with zero residual", () => {
    for (const b of P.bones.filter((b) => b.muscles.length < 3)) {
      for (let i = 0; i < 50; i++) {
        const v = randomValues(
          r,
          b.muscles.map((m) => m.name),
        );
        const res = decomposeBone(b, boneRotation(b, v));
        closeValues(res.values, v);
        expect(res.residualDeg).toBeLessThan(1e-6);
      }
    }
  });

  it("reports the dropped component for bones with fewer than 3 DoF", () => {
    // leftLowerArm has flexion (-Y) and twist (+X); a rotation about Z cannot be represented.
    const b = bone("leftLowerArm");
    const q = quatFromAxisAngleRad([0, 0, 1], 20 * DEG2RAD);
    const res = decomposeBone(b, q);
    expect(res.residualDeg).toBeCloseTo(20, 6);
    // 1-DoF: knee-like single axis
    const knee = bone("leftIndexDistal");
    const res1 = decomposeBone(knee, quatMul(quatFromAxisAngleRad([0, 0, -1], 30 * DEG2RAD), quatFromAxisAngleRad([0, 1, 0], 10 * DEG2RAD)));
    expect(res1.residualDeg).toBeGreaterThan(5);
  });

  it("represents a 2-DoF rotation exactly at a 90° inner angle", () => {
    // finger curled 90°: a twist about the finger (+X) is then a rotation about the spread axis,
    // so spread 5° + twist 20° is spread -15° with nothing dropped
    const b = bone("leftRingProximal");
    const q = quatMul(boneRotation(b, { "leftRingProximal.spread": 5, "leftRingProximal.curl": 90 }), quatFromAxisAngleRad([1, 0, 0], 20 * DEG2RAD));
    const res = decomposeBone(b, q);
    expect(res.residualDeg).toBeLessThan(1e-6);
    expect(res.values["leftRingProximal.spread"]).toBeCloseTo(-15, 6);
    expect(res.values["leftRingProximal.curl"]).toBeCloseTo(90, 6);
  });

  it("finds the closest 2-DoF rotation (no grid point is closer)", () => {
    const r = rng(7);
    const resid = (b: BoneDef, v: MuscleValues, q: Quat) => quatAngleRad(quatMul(quatConjugate(boneRotation(b, v)), q)) / DEG2RAD;
    for (const name of ["leftRingProximal", "leftLowerArm", "leftHand", "leftFoot", "leftThumbMetacarpal"]) {
      const b = bone(name);
      const [n1, n2] = b.muscles.map((m) => m.name) as [string, string];
      for (let i = 0; i < 5; i++) {
        const axis = [r() - 0.5, r() - 0.5, r() - 0.5] as Vec3;
        const q = quatFromAxisAngleRad(scale(axis, 1 / length(axis)), r() * Math.PI);
        const res = decomposeBone(b, q);
        expect(resid(b, res.values, q)).toBeCloseTo(res.residualDeg, 6);
        let best = Infinity;
        for (let a = -180; a < 180; a += 4) for (let c = -180; c < 180; c += 4) best = Math.min(best, resid(b, { [n1]: a, [n2]: c }, q));
        expect(res.residualDeg).toBeLessThanOrEqual(best + 1e-6);
      }
    }
  });

  it("reconstructs the rotation at the upperArm flexion ±90° gimbal lock, keeping θ1 from prev", () => {
    const b = bone("leftUpperArm");
    for (const flex of [90, -60 /* not singular, sanity */]) {
      const v = { "leftUpperArm.abduction": 20, "leftUpperArm.flexion": flex, "leftUpperArm.twist": 30 };
      const q = boneRotation(b, v);
      const res = decomposeBone(b, q, { "leftUpperArm.abduction": 20 });
      expect(quatAngleRad(quatMul(boneRotation(b, res.values), [-q[0], -q[1], -q[2], q[3]] as Quat))).toBeLessThan(1e-6);
      if (flex === 90) expect(res.values["leftUpperArm.abduction"]).toBeCloseTo(20, 6);
    }
  });
});

describe("VRM 0.x frame conversion", () => {
  it("quatTurnY180 equals Ry(π)⁻¹ q Ry(π) and preserves vector rotation in the turned frame", async () => {
    const { quatTurnY180, vecTurnY180, quatConjugate } = await import("../src/muscles");
    const ry: Quat = quatFromAxisAngleRad([0, 1, 0], Math.PI);
    const q = boneRotation(bone("leftUpperArm"), { "leftUpperArm.abduction": 30, "leftUpperArm.flexion": 20, "leftUpperArm.twist": 10 });
    expect(quatApproxEqual(quatTurnY180(q), quatMul(quatMul(quatConjugate(ry), q), ry))).toBe(true);
    // Rotating a turned vector with the turned quaternion == turning the rotated vector.
    const v: Vec3 = [0.3, -0.2, 0.9];
    const a = quatRotate(quatTurnY180(q), vecTurnY180(v));
    const b = vecTurnY180(quatRotate(q, v));
    for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i]!, 12);
  });
});
