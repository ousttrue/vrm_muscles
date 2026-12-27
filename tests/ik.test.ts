import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P, lowerarmTwistProfile, quatApproxEqual, RAD2DEG, sub, type Vec3 } from "../src/muscles";
import { bendDirection, buildIkRig, ikBones, solveFullBody, type IkState, type IkTarget } from "../src/ik/fullBody";
import { boneHeadPositions, createBoxman } from "../src/vrm/boxman";
import { applyPose, setTwistConstraint } from "../src/vrm/model";

const man = createBoxman(P);
const rest = boneHeadPositions(man);
const rig = buildIkRig(P, man.effective.limits, rest);
const tpose: IkState = { muscles: {}, position: rest.get("hips")!, rotation: [0, 0, 0, 1] };
const dist = (a: Vec3, b: Vec3) => Math.hypot(...sub(a, b));
const at = (s: IkState, bone: string) => ikBones(rig, s).get(bone)!;
const hold = (s: IkState, bone: string, weight = 10): IkTarget => ({ bone, ...at(s, bone), weight });
const inRange = (s: IkState) => {
  for (const [name, v] of Object.entries(s.muscles)) {
    const l = P.muscleMap.get(name)!;
    expect(v, name).toBeGreaterThanOrEqual(l.minDeg);
    expect(v, name).toBeLessThanOrEqual(l.maxDeg);
  }
};
const FEET = ["leftFoot", "rightFoot"];

describe("full-body IK", () => {
  it("its forward kinematics is the model's", () => {
    const s: IkState = {
      muscles: { "spine.flexion": 20, "chest.rotation": 10, "leftShoulder.elevation": 10, "leftUpperArm.abduction": -50, "leftUpperArm.flexion": 30, "leftLowerArm.flexion": 70, "rightUpperLeg.flexion": 60, "rightLowerLeg.flexion": 80 },
      position: [0.1, 0.8, 0.2],
      rotation: [0, Math.sin(0.2), 0, Math.cos(0.2)],
    };
    applyPose(man, s.muscles, { position: s.position, rotation: s.rotation });
    man.scene.updateMatrixWorld(true);
    for (const [bone, t] of ikBones(rig, s)) {
      const node = man.getBoneNode(bone)!;
      expect(dist(node.getWorldPosition(new THREE.Vector3()).toArray(), t.position), bone).toBeLessThan(1e-9);
      expect(quatApproxEqual(node.getWorldQuaternion(new THREE.Quaternion()).toArray() as never, t.rotation, 1e-9), bone).toBe(true);
    }
  });

  it("lowerarm_twist with the constraint: the hand is where the rig says, bent about both axes too", () => {
    const m = createBoxman(lowerarmTwistProfile);
    setTwistConstraint(m, lowerarmTwistProfile, true);
    const r = buildIkRig(m.effective.profile, m.effective.limits, boneHeadPositions(m));
    const s: IkState = { ...tpose, muscles: { "leftUpperArm.abduction": -40, "leftLowerArm.flexion": 60, "leftLowerArmTwist.twist": 70, "leftHand.flexion": 30, "leftHand.deviation": 15 } };
    applyPose(m, s.muscles, { position: s.position });
    m.scene.updateMatrixWorld(true);
    for (const bone of ["leftLowerArm", "leftHand"]) {
      const node = m.getBoneNode(bone)!;
      const t = ikBones(r, s).get(bone)!;
      expect(dist(node.getWorldPosition(new THREE.Vector3()).toArray(), t.position), bone).toBeLessThan(1e-9);
      expect(quatApproxEqual(node.getWorldQuaternion(new THREE.Quaternion()).toArray() as never, t.rotation, 1e-9), bone).toBe(true);
    }
    // and an arm that twists to hold the hand while the elbow moves writes the twist bone's muscle
    const hand = ikBones(r, s).get("leftHand")!;
    const e = ikBones(r, s).get("leftLowerArm")!.position;
    const next = solveFullBody(r, s, [{ bone: "leftHand", ...hand, weight: 10 }, { bone: "leftLowerArm", position: [e[0], e[1] - 0.05, e[2]], weight: 1 }], { moveRoot: false, rest: s });
    expect(dist(ikBones(r, next).get("leftHand")!.position, hand.position)).toBeLessThan(0.01);
    expect(next.muscles["leftLowerArmTwist.twist"]).toBeDefined();
    m.dispose();
  });

  /** Degrees between where the joint points and the pole, about the line of the limb. */
  const poleOff = (s: IkState, mid: string, pole: Vec3) => {
    const v = (a: Vec3) => new THREE.Vector3(...a);
    const root = v(at(s, mid.replace("Lower", "Upper")).position);
    const n = v(at(s, mid.replace("LowerArm", "Hand").replace("LowerLeg", "Foot")).position).sub(root).normalize();
    return v(bendDirection(rig, s, mid)!).angleTo(v(pole).sub(root).projectOnPlane(n)) * RAD2DEG;
  };

  it("elbows point back and knees forward, straight or bent", () => {
    for (const side of ["left", "right"]) {
      for (const deg of [0, 60]) {
        const s: IkState = { ...tpose, muscles: { [`${side}LowerArm.flexion`]: deg, [`${side}LowerLeg.flexion`]: deg } };
        expect(bendDirection(rig, s, `${side}LowerArm`)![2]).toBeLessThan(-0.8);
        expect(bendDirection(rig, s, `${side}LowerLeg`)![2]).toBeGreaterThan(0.8);
      }
    }
  });

  it("a pole turns the elbow / knee toward it; the hand / foot and the trunk stay", () => {
    const s: IkState = { ...tpose, muscles: { "leftUpperArm.abduction": -40, "leftUpperArm.flexion": 40, "leftLowerArm.flexion": 80, "leftUpperLeg.flexion": 60, "leftLowerLeg.flexion": 80 } };
    for (const [mid, end, move] of [["leftLowerArm", "leftHand", [0.15, -0.3, -0.1]], ["leftLowerLeg", "leftFoot", [0.25, 0.1, 0.3]]] as const) {
      const p = at(s, mid).position;
      const pole: Vec3 = [p[0] + move[0], p[1] + move[1], p[2] + move[2]];
      expect(poleOff(s, mid, pole), mid).toBeGreaterThan(10);
      const { rotation: _, ...handOnly } = hold(s, end);
      const r = solveFullBody(rig, s, [end === "leftHand" ? handOnly : hold(s, end)], { moveRoot: false, rest: s, poles: [{ bone: mid, position: pole }] });
      expect(poleOff(r, mid, pole), mid).toBeLessThan(2);
      expect(dist(at(r, end).position, at(s, end).position), mid).toBeLessThan(0.005);
      expect(dist(at(r, "head").position, at(s, "head").position), mid).toBeLessThan(0.005);
      inRange(r);
    }
  });

  it("a pole works on a straight leg, and holds while the hand is dragged", () => {
    const pole: Vec3 = [0.5, 0.5, 0.5];
    const leg = solveFullBody(rig, tpose, [hold(tpose, "leftFoot")], { moveRoot: false, rest: tpose, poles: [{ bone: "leftLowerLeg", position: pole }] });
    expect(poleOff(leg, "leftLowerLeg", pole)).toBeLessThan(6); // the foot, held flat, gives way
    expect(dist(at(leg, "leftFoot").position, at(tpose, "leftFoot").position)).toBeLessThan(0.005);

    const s: IkState = { ...tpose, muscles: { "leftUpperArm.abduction": -40, "leftUpperArm.flexion": 40, "leftLowerArm.flexion": 80 } };
    const e = at(s, "leftLowerArm").position, d = bendDirection(rig, s, "leftLowerArm")!, h = at(s, "leftHand").position;
    const elbow: Vec3 = [e[0] + d[0] * 0.3, e[1] + d[1] * 0.3, e[2] + d[2] * 0.3];
    const to: Vec3 = [h[0] - 0.05, h[1] + 0.15, h[2] + 0.05];
    const r = solveFullBody(rig, s, [{ bone: "leftHand", position: to, weight: 1 }], { moveRoot: false, rest: s, poles: [{ bone: "leftLowerArm", position: elbow }] });
    expect(dist(at(r, "leftHand").position, to)).toBeLessThan(0.01);
    expect(poleOff(r, "leftLowerArm", elbow)).toBeLessThan(3);
    inRange(r);
  });

  it("a pole out of reach stops at the limits", () => {
    const s: IkState = { ...tpose, muscles: { "leftUpperLeg.flexion": 60, "leftLowerLeg.flexion": 80 } };
    const r = solveFullBody(rig, s, [hold(s, "leftFoot")], { moveRoot: false, rest: s, poles: [{ bone: "leftLowerLeg", position: [0.1, 0.5, -2] }] });
    inRange(r);
    expect(dist(at(r, "leftFoot").position, at(s, "leftFoot").position)).toBeLessThan(0.03);
  });

  it("lowering the hips with the feet held bends the knees forward, the same on both sides", () => {
    const p = tpose.position;
    const s = solveFullBody(rig, { ...tpose, position: [p[0], p[1] - 0.25, p[2]] }, FEET.map((f) => hold(tpose, f)), { moveRoot: false, rest: tpose });
    for (const f of FEET) expect(dist(at(s, f).position, at(tpose, f).position), f).toBeLessThan(0.005);
    expect(s.muscles["leftLowerLeg.flexion"]).toBeGreaterThan(40);
    expect(at(s, "leftLowerLeg").position[2]).toBeGreaterThan(0.05);
    for (const m of ["UpperLeg.flexion", "LowerLeg.flexion", "Foot.dorsiflexion"]) expect(s.muscles[`left${m}`]).toBeCloseTo(s.muscles[`right${m}`]!, 1);
    inRange(s);
  });

  it("a hand reaches a target within reach, from a straight arm too", () => {
    for (const target of [[0.25, 1.1, 0.3], [0.3, 1.5, 0.2], [0.1, 1.25, 0.35], [0.35, rest.get("leftHand")![1], 0]] as Vec3[]) {
      const s = solveFullBody(rig, tpose, [...FEET.map((f) => hold(tpose, f)), { bone: "leftHand", position: target, weight: 1 }], { moveRoot: true, rest: tpose, iterations: 60 });
      expect(dist(at(s, "leftHand").position, target), String(target)).toBeLessThan(0.005);
      inRange(s);
    }
  });

  it("reaching for the floor takes the whole body along, the feet stay", () => {
    const target: Vec3 = [0.2, 0.25, 0.35];
    let s = tpose;
    for (let i = 0; i < 6; i++) s = solveFullBody(rig, s, [...FEET.map((f) => hold(tpose, f)), { bone: "leftHand", position: target, weight: 1 }], { moveRoot: true, rest: tpose });
    expect(dist(at(s, "leftHand").position, target)).toBeLessThan(0.02);
    for (const f of FEET) expect(dist(at(s, f).position, at(tpose, f).position), f).toBeLessThan(0.01);
    expect(s.position[1]).toBeLessThan(tpose.position[1]);
    inRange(s);
  });

  it("out of reach: stretches toward it and stays finite and stable", () => {
    const target: Vec3 = [3, 3, 0];
    let s = tpose;
    for (let i = 0; i < 10; i++) s = solveFullBody(rig, s, [...FEET.map((f) => hold(tpose, f)), { bone: "leftHand", position: target, weight: 1 }], { moveRoot: true, rest: tpose });
    const next = solveFullBody(rig, s, [...FEET.map((f) => hold(tpose, f)), { bone: "leftHand", position: target, weight: 1 }], { moveRoot: true, rest: tpose });
    expect(dist(at(next, "leftHand").position, at(s, "leftHand").position)).toBeLessThan(0.02);
    inRange(s);
  });

  it("moving an elbow with the hand held keeps the hand", () => {
    const bent: IkState = { ...tpose, muscles: { "leftUpperArm.abduction": -60, "leftUpperArm.flexion": 30, "leftLowerArm.flexion": 80, "leftIndexProximal.curl": 30 } };
    const e = at(bent, "leftLowerArm").position;
    const target: Vec3 = [e[0] + 0.05, e[1] + 0.06, e[2]];
    const s = solveFullBody(rig, bent, [hold(bent, "leftHand"), { bone: "leftLowerArm", position: target, weight: 1 }], { moveRoot: false, rest: bent });
    expect(dist(at(s, "leftHand").position, at(bent, "leftHand").position)).toBeLessThan(0.01);
    expect(dist(at(s, "leftLowerArm").position, target)).toBeLessThan(dist(e, target) / 2);
    expect(s.muscles["leftIndexProximal.curl"]).toBe(30); // fingers are not touched
  });

  it("nothing asked, nothing moved", () => {
    const s: IkState = { ...tpose, muscles: { "leftUpperArm.abduction": -75, "leftLowerArm.flexion": 10 } };
    expect(solveFullBody(rig, s, [...FEET, "leftHand"].map((b) => hold(s, b)), { moveRoot: true, rest: s }).muscles).toEqual(s.muscles);
  });
});
