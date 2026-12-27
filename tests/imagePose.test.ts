// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P, quatApproxEqual, quatFromMat3, mat3FromQuat, quatPow, quatMul, quatFromTo, quatRotate, type Quat, type Vec3 } from "../src/muscles";
import { createBoxman, type BoxmanModel, type BoxmanParams } from "../src/vrm/boxman";
import { applyPose } from "../src/vrm/model";
import { mirrorFit, smoothFit } from "../src/imagePose/stream";
import { mirrorMuscleName } from "../src/muscles/mirror";
import { assignHands, estimateShape, faceExpressions, fitPose, frameRotation, toSpec, type Detection, type Pt2 } from "../src/imagePose/fit";

const V = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const wp = (m: BoxmanModel, b: string): Vec3 => V(m.getBoneNode(b)!.getWorldPosition(new THREE.Vector3()));
const wq = (m: BoxmanModel, b: string) => m.getBoneNode(b)!.getWorldQuaternion(new THREE.Quaternion());
/** A point at `offset` (T-Pose frame) from a bone's head, moved with the bone. */
const along = (m: BoxmanModel, b: string, offset: Vec3): Vec3 =>
  V(new THREE.Vector3(...offset).applyQuaternion(wq(m, b)).add(m.getBoneNode(b)!.getWorldPosition(new THREE.Vector3())));
const restOf = (m: BoxmanModel) => {
  applyPose(m, {});
  m.scene.updateMatrixWorld(true);
  const rest = new Map<string, Vec3>();
  for (const b of ["hips", ...P.bones.map((d) => d.bone)]) if (m.getBoneNode(b)) rest.set(b, wp(m, b));
  return rest;
};
/** The image: an orthographic front view, 1 m = 1000 px, origin at the image's center. */
const px = (p: Vec3): Pt2 => [500 + p[0] * 1000, 1000 - p[1] * 1000];

/**
 * The landmarks MediaPipe would report for the box man in its current pose (spec frame -> MediaPipe frame,
 * which is its own inverse). The rest positions give the fixed offsets (ears, nose, heel, finger tips).
 */
function synth(m: BoxmanModel, rest: ReadonlyMap<string, Vec3>, opts: { hands?: boolean; face?: boolean } = {}): Detection {
  m.scene.updateMatrixWorld(true);
  const r = (b: string) => rest.get(b)!;
  const tipOffset = (b: string, prev: string): Vec3 => {
    const d = new THREE.Vector3(...r(b)).sub(new THREE.Vector3(...r(prev))).normalize().multiplyScalar(0.02);
    return [d.x, d.y, d.z];
  };
  const world: Vec3[] = Array.from({ length: 33 }, () => [0, 0, 0] as Vec3);
  const set = (i: number, p: Vec3) => (world[i] = p);
  set(7, along(m, "head", [0.07, 0.05, 0]));
  set(8, along(m, "head", [-0.07, 0.05, 0]));
  set(0, along(m, "head", [0, 0.05 - 0.02, 0.1]));
  for (const [s, o] of [["left", 0], ["right", 1]] as const) {
    set(11 + o, wp(m, `${s}UpperArm`));
    set(13 + o, wp(m, `${s}LowerArm`));
    set(15 + o, wp(m, `${s}Hand`));
    set(17 + o, wp(m, `${s}LittleProximal`));
    set(19 + o, wp(m, `${s}IndexProximal`));
    set(23 + o, wp(m, `${s}UpperLeg`));
    set(25 + o, wp(m, `${s}LowerLeg`));
    set(27 + o, wp(m, `${s}Foot`));
    set(29 + o, along(m, `${s}Foot`, [0, -0.06, -0.05]));
    const toes = new THREE.Vector3(...r(`${s}Toes`)).sub(new THREE.Vector3(...r(`${s}Foot`)));
    set(31 + o, along(m, `${s}Toes`, [0, 0, toes.z / 2]));
  }
  const hands = (["left", "right"] as const).map((s) => {
    const pts: Vec3[] = [wp(m, `${s}Hand`)];
    for (const [f, segs] of [
      ["Thumb", ["Metacarpal", "Proximal", "Distal"]],
      ["Index", ["Proximal", "Intermediate", "Distal"]],
      ["Middle", ["Proximal", "Intermediate", "Distal"]],
      ["Ring", ["Proximal", "Intermediate", "Distal"]],
      ["Little", ["Proximal", "Intermediate", "Distal"]],
    ] as const) {
      for (const seg of segs) pts.push(wp(m, `${s}${f}${seg}`));
      pts.push(along(m, `${s}${f}Distal`, tipOffset(`${s}${f}Distal`, `${s}${f}${segs[1]}`)));
    }
    return { world: pts.map(toSpec), image: pts.map(px) };
  });
  const det: Detection = {
    image: { width: 1000, height: 1000 },
    pose: { world: world.map(toSpec), image: world.map(px), visibility: world.map(() => 1) },
    hands: opts.hands ? hands : [],
  };
  if (opts.face) {
    const e = new THREE.Matrix4().makeRotationFromQuaternion(wq(m, "head")).elements;
    det.face = { image: [], matrix: Array.from(e), blendshapes: {} };
  }
  return det;
}

describe("image pose: helpers", () => {
  it("frameRotation maps the first direction exactly and the second as near as it can", () => {
    const q = frameRotation([1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 1]);
    const a = quatRotate(q, [1, 0, 0]);
    const b = quatRotate(q, [0, 0, 1]);
    expect(a[1]).toBeCloseTo(1, 12);
    expect(b[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(b[2]).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it("quatFromMat3 / quatPow / quatFromTo", () => {
    const q: Quat = [0.1, -0.5, 0.3, 0.8].map((v) => v / Math.hypot(0.1, 0.5, 0.3, 0.8)) as unknown as Quat;
    expect(quatApproxEqual(quatFromMat3(mat3FromQuat(q)), q)).toBe(true);
    expect(quatApproxEqual(quatMul(quatPow(q, 0.3), quatPow(q, 0.7)), q)).toBe(true);
    const r = quatRotate(quatFromTo([1, 0, 0], [0, -2, 0]), [1, 0, 0]);
    expect(r[1]).toBeCloseTo(-1, 12);
    const back = quatRotate(quatFromTo([1, 0, 0], [-1, 0, 0]), [1, 0, 0]);
    expect(back[0]).toBeCloseTo(-1, 12);
  });

  it("assigns hands to the nearer wrist, not to MediaPipe's label", () => {
    const m = createBoxman(P);
    const det = synth(m, restOf(m), { hands: true });
    const [l, r] = det.hands;
    const swapped: Detection = { ...det, hands: [{ ...r!, handedness: "left" }, { ...l!, handedness: "right" }] };
    expect(assignHands(swapped)).toEqual({ left: 1, right: 0 });
  });
});

describe("image pose: body shape (§7.1)", () => {
  it("measures the parameters of the box man it sees", () => {
    const params: BoxmanParams = { height: 1.62, heads: 6.5, shoulderWidth: 0.36, hipWidth: 0.2, armLength: 0.55, legLength: 0.78 };
    const m = createBoxman(P, params);
    const rest = restOf(m);
    const det = synth(m, rest);
    const head = params.height / params.heads;
    const headY = params.height - head;
    // face mesh: chin at the head bone, upper forehead at head / 1.22 above it
    const face: Pt2[] = [];
    face[152] = px([0, headY, 0]);
    face[10] = px([0, headY + head / 1.22, 0]);
    det.face = { image: face, blendshapes: {} };
    const got = estimateShape(det);
    expect(got.warnings).toEqual([]);
    for (const k of Object.keys(params) as Array<keyof BoxmanParams>) expect(got.params[k], k).toBeCloseTo(params[k], 6);
  });

  it("without the face, the head takes the base shape's proportion", () => {
    const m = createBoxman(P);
    const got = estimateShape(synth(m, restOf(m)));
    expect(got.warnings.length).toBe(1);
    expect(got.params.height / got.params.heads).toBeCloseTo((0.22 * (got.params.height - got.params.height / got.params.heads)) / 1.5, 9);
  });
});

describe("image pose: fitting (§7.2)", () => {
  const muscles: Record<string, number> = {
    "leftUpperArm.abduction": -60,
    "leftUpperArm.flexion": 30,
    "leftUpperArm.twist": 20,
    "leftLowerArm.flexion": 60,
    "leftLowerArm.twist": 30,
    "leftHand.flexion": 20,
    "leftHand.deviation": 10,
    "rightUpperArm.abduction": -70,
    "rightUpperArm.flexion": -20,
    "rightLowerArm.flexion": 40,
    "leftUpperLeg.flexion": 40,
    "leftUpperLeg.abduction": 10,
    "leftUpperLeg.twist": 10,
    "leftLowerLeg.flexion": 50,
    "leftFoot.dorsiflexion": 10,
    "leftIndexProximal.curl": 40,
    "leftIndexIntermediate.curl": 50,
    "leftMiddleProximal.curl": 30,
    "leftThumbProximal.curl": 30,
    "head.flexion": 20,
    "head.rotation": -15,
  };
  const m = createBoxman(P);
  const rest = restOf(m);
  applyPose(m, muscles);
  const det = synth(m, rest, { hands: true, face: true });
  const fit = fitPose(det, { profile: P, limits: m.effective.limits, rest });

  it("finds the muscles that the landmarks determine", () => {
    expect(fit.warnings).toEqual([]);
    for (const name of [
      "leftUpperArm.abduction",
      "leftUpperArm.flexion",
      "leftUpperArm.twist",
      "leftLowerArm.flexion",
      "leftLowerArm.twist",
      "leftHand.flexion",
      "leftHand.deviation",
      "rightLowerArm.flexion",
      "leftUpperLeg.flexion",
      "leftUpperLeg.abduction",
      "leftUpperLeg.twist",
      "leftLowerLeg.flexion",
      "leftFoot.dorsiflexion",
    ])
      expect(fit.muscles[name] ?? 0, name).toBeCloseTo(muscles[name]!, 0);
  });

  it("puts the joints and finger tips where they were", () => {
    const before = synth(m, rest, { hands: true });
    applyPose(m, fit.muscles, fit.root);
    const after = synth(m, rest, { hands: true });
    applyPose(m, muscles);
    for (const i of [13, 14, 15, 16, 25, 26, 27, 28, 31, 32])
      expect(Math.hypot(...(after.pose!.world[i]!.map((v, k) => v - before.pose!.world[i]![k]!) as [number, number, number])), `pose ${i}`).toBeLessThan(3e-3);
    for (const [h, hand] of before.hands.entries())
      for (const [i, p] of hand.world.entries()) {
        const q = after.hands[h]!.world[i]!;
        // relative to the wrist (the hand landmarks' origin does not matter)
        const d = (v: Vec3, o: Vec3) => [v[0] - o[0], v[1] - o[1], v[2] - o[2]];
        const a = d(q, after.hands[h]!.world[0]!), b = d(p, hand.world[0]!);
        expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!), `hand ${h} ${i}`).toBeLessThan(3e-3);
      }
  });

  it("turns the head as the face says (shared with the neck)", () => {
    applyPose(m, fit.muscles, fit.root);
    m.scene.updateMatrixWorld(true);
    const got = wq(m, "head");
    applyPose(m, muscles);
    m.scene.updateMatrixWorld(true);
    expect(got.angleTo(wq(m, "head"))).toBeLessThan(3e-3); // muscles are rounded to 0.1°
    expect(fit.muscles["neck.flexion"]).toBeCloseTo(10, 0);
  });

  it("stands on the ground and keeps the root unrotated", () => {
    expect(quatApproxEqual(fit.root.rotation, [0, 0, 0, 1], 1e-9)).toBe(true);
    const hipsY = rest.get("hips")![1];
    // the right leg is straight and its foot flat: the hips stay at the rest height
    expect(fit.root.position[1]).toBeCloseTo(hipsY, 3);
  });

  it("mirrors: the same muscles on the other side fit to the same values", () => {
    const mirrored: Record<string, number> = {};
    for (const [k, v] of Object.entries(muscles)) {
      if (k.startsWith("left")) mirrored["right" + k.slice(4)] = v;
      else if (k.startsWith("right")) mirrored["left" + k.slice(5)] = v;
      else if (/\.(lateral|rotation)$/.test(k)) mirrored[k] = -v;
      else mirrored[k] = v;
    }
    const mm = createBoxman(P);
    const r2 = restOf(mm);
    applyPose(mm, mirrored);
    const f2 = fitPose(synth(mm, r2, { hands: true, face: true }), { profile: P, limits: mm.effective.limits, rest: r2 });
    for (const [k, v] of Object.entries(fit.muscles)) {
      const mk = k.startsWith("left") ? "right" + k.slice(4) : k.startsWith("right") ? "left" + k.slice(5) : k;
      const mv = /^(spine|chest|upperChest|neck|head)\.(lateral|rotation)$/.test(k) ? -v : v;
      expect(f2.muscles[mk] ?? 0, k).toBeCloseTo(mv, 0);
    }
  });
});

describe("image pose: limbs not seen (§7.2)", () => {
  const muscles: Record<string, number> = {
    "leftUpperArm.abduction": -60,
    "leftUpperArm.flexion": 30,
    "leftLowerArm.flexion": 60,
    "leftLowerArm.twist": 30,
    "leftIndexProximal.curl": 40,
    "leftUpperLeg.flexion": 40,
    "leftLowerLeg.flexion": 50,
    "rightUpperLeg.flexion": 20,
  };
  const m = createBoxman(P);
  const rest = restOf(m);
  applyPose(m, muscles);
  const full = synth(m, rest, { hands: true });
  const fitAll = fitPose(full, { profile: P, limits: m.effective.limits, rest });
  const hide = (det: Detection, idx: readonly number[]): Detection => ({
    ...det,
    pose: { ...det.pose!, visibility: det.pose!.visibility.map((v, i) => (idx.includes(i) ? 0 : v)) },
  });

  it("an arm or a leg not seen takes the other side's muscles (the mirror pose)", () => {
    // right arm (shoulder, elbow, wrist) and right leg (hip, knee, ankle) hidden; the right hand is not found either
    const det = hide({ ...full, hands: [full.hands[0]!] }, [12, 14, 16, 24, 26, 28]);
    const fit = fitPose(det, { profile: P, limits: m.effective.limits, rest });
    expect(fit.warnings).toEqual(["right の腕が見えないので、left の鏡像にしました", "right の脚が見えないので、left の鏡像にしました"]);
    for (const bone of ["UpperArm", "LowerArm", "Hand", "IndexProximal", "UpperLeg", "LowerLeg", "Foot"]) {
      for (const d of P.boneMap.get(`left${bone}`)!.muscles) {
        const right = `right${d.name.slice(4)}`;
        expect(fit.muscles[right] ?? 0, right).toBeCloseTo(fitAll.muscles[d.name] ?? 0, 6);
      }
    }
    // stands on the lower foot, now that both legs are bent the same
    applyPose(m, fit.muscles, fit.root);
    m.scene.updateMatrixWorld(true);
    const lowest = Math.min(...["leftFoot", "rightFoot", "leftToes", "rightToes"].map((b) => wp(m, b)[1] - rest.get(b)![1]));
    expect(lowest).toBeCloseTo(0, 6);
    applyPose(m, muscles);
  });

  it("with neither side seen, the limbs stay in the T-Pose", () => {
    const fit = fitPose(hide(full, [11, 12, 13, 14, 15, 16]), { profile: P, limits: m.effective.limits, rest });
    expect(fit.warnings).toEqual(["left の腕が見えないので動かしません", "right の腕が見えないので動かしません"]);
    expect(Object.keys(fit.muscles).filter((k) => /Arm|Hand|Thumb|Index|Middle|Ring|Little/.test(k))).toEqual([]);
  });
});

describe("image pose: beyond the limits (§7.2)", () => {
  it("reports a clamp, and the hand only points when the forearm's twist was cut", () => {
    // the palm turned up from the T-Pose's palm down: more forearm twist than its ±90° (applyPose does not clamp)
    const muscles = { "leftUpperArm.flexion": 60, "leftLowerArm.flexion": 45, "leftLowerArm.twist": 150 };
    const m = createBoxman(P);
    const rest = restOf(m);
    applyPose(m, muscles);
    const det = synth(m, rest, { hands: true });
    const fit = fitPose(det, { profile: P, limits: m.effective.limits, rest });
    expect(fit.warnings).toEqual(["leftLowerArm.twist: 150° → 90°（可動域でクランプ）"]);
    expect(fit.muscles["leftLowerArm.twist"]).toBe(90);
    // the hand does not try to make up the roll with its flexion and deviation: it only bends a little, as the
    // middle knuckle sits ~7° off the forearm's line and the roll is 60° short
    expect(Math.abs(fit.muscles["leftHand.flexion"] ?? 0)).toBeLessThan(10);
    expect(Math.abs(fit.muscles["leftHand.deviation"] ?? 0)).toBeLessThan(10);
    // and still points along the palm: the middle finger's knuckle is where it was
    const before = wp(m, "leftMiddleProximal");
    applyPose(m, fit.muscles, fit.root);
    m.scene.updateMatrixWorld(true);
    const after = wp(m, "leftMiddleProximal");
    expect(Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2])).toBeLessThan(3e-3);
  });
});

describe("image pose: expressions and lookAt (§7.3)", () => {
  it("maps the blendshapes to the presets", () => {
    const { expressions, look } = faceExpressions({
      eyeBlinkLeft: 0.9,
      jawOpen: 0.5,
      mouthSmileLeft: 0.6,
      mouthSmileRight: 0.4,
      eyeLookOutLeft: 0.5,
      eyeLookInRight: 0.5,
      eyeLookUpLeft: 0.2,
      eyeLookUpRight: 0.2,
    });
    expect(expressions).toEqual({ blinkLeft: 0.9, aa: 0.5, happy: 0.5 });
    // both eyes turn to the person's left, a little up
    expect(look).toEqual({ yaw: 15, pitch: 6 });
  });
});

describe("webcam: mirror and smoothing (§7.4)", () => {
  it("the mirrored fit is the fit of the mirrored person", () => {
    // fit a pose, and the mirror pose; mirroring the first fit gives the second
    const muscles: Record<string, number> = {
      "leftUpperArm.abduction": -50,
      "leftUpperArm.flexion": 40,
      "leftLowerArm.flexion": 70,
      "rightUpperLeg.flexion": 30,
      "rightLowerLeg.flexion": 40,
      "head.rotation": 20,
      "head.lateral": -10,
    };
    const mirrored = Object.fromEntries(
      Object.entries(muscles).map(([k, v]) => [mirrorMuscleName(k), /^head\.(lateral|rotation)$/.test(k) ? -v : v]),
    );
    const m = createBoxman(P);
    const rest = restOf(m);
    const fitOf = (ms: Record<string, number>) => {
      applyPose(m, ms);
      return fitPose(synth(m, rest, { hands: true, face: true }), { profile: P, limits: m.effective.limits, rest });
    };
    const a = mirrorFit(fitOf(muscles), P);
    const b = fitOf(mirrored);
    for (const k of new Set([...Object.keys(a.muscles), ...Object.keys(b.muscles)])) expect(a.muscles[k] ?? 0, k).toBeCloseTo(b.muscles[k] ?? 0, 0);
    expect(quatApproxEqual(a.root.rotation, b.root.rotation, 1e-6)).toBe(true);
  });

  it("mirrors the expressions and the lookAt", () => {
    const r = mirrorFit(
      {
        muscles: {},
        root: { position: [0.1, 1, 0], rotation: [0, 0, 0, 1] },
        expressions: { blinkLeft: 1, aa: 0.5 },
        look: { yaw: 20, pitch: 5 },
        hands: { left: 0 },
        warnings: ["right の腕が見えないので、left の鏡像にしました", "leftLowerArm.twist: 173° → 90°（可動域でクランプ）"],
      },
      P,
    );
    expect(r.expressions).toEqual({ blinkRight: 1, aa: 0.5 });
    expect(r.look).toEqual({ yaw: -20, pitch: 5 });
    expect(r.root.position).toEqual([-0.1, 1, 0]);
    expect(r.hands).toEqual({ right: 0 });
    expect(r.warnings).toEqual(["left の腕が見えないので、right の鏡像にしました", "rightLowerArm.twist: 173° → 90°（可動域でクランプ）"]);
  });

  it("smooths toward the new frame", () => {
    const base = { root: { position: [0, 1, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat }, hands: {}, warnings: [] };
    const prev = { ...base, muscles: { "head.flexion": 10, "spine.rotation": 4 }, expressions: { aa: 1 } };
    const turn = Math.SQRT1_2;
    const next = { ...base, root: { position: [0, 0.8, 0] as Vec3, rotation: [0, turn, 0, turn] as Quat }, muscles: { "head.flexion": 30 }, expressions: {} };
    const s = smoothFit(prev, next, 0.75);
    expect(s.muscles).toEqual({ "head.flexion": 15, "spine.rotation": 3 });
    expect(s.expressions).toEqual({ aa: 0.75 });
    expect(s.root.position[1]).toBeCloseTo(0.95, 12);
    // a quarter of the 90° turn about Y
    expect(quatApproxEqual(s.root.rotation, quatPow([0, turn, 0, turn], 0.25), 1e-12)).toBe(true);
    expect(smoothFit(prev, next, 0)).toBe(next);
  });
});
