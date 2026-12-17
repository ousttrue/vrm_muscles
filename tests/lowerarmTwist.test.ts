// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { VRMHumanoid, type VRM } from "@pixiv/three-vrm";
import {
  boneRotation,
  constraintControlProfile,
  decomposeBone,
  defaultProfile,
  foldedChildDef,
  foldTwist,
  lowerarmTwistProfile as T,
  poseRotations,
  quatApproxEqual,
  splitRoll,
  twistBones,
} from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { applyPose, exportVrma, poseFromVrma, setTwistConstraint } from "../src/vrm/model";
import { setupLowerArmTwist } from "../src/vrm/lowerarmTwist";

const values: Record<string, number> = {
  "leftLowerArm.flexion": 40,
  "leftLowerArmTwist.twist": 70,
  "leftHand.flexion": 30,
  "leftHand.deviation": -15,
  "rightLowerArmTwist.twist": -50,
};

describe("lowerarm_twist profile", () => {
  it("moves the forearm twist to LowerArmTwist, 89 muscles as before", () => {
    expect(T.id).toBe("synkai.lowerarm_twist/0.1");
    expect(T.muscleNames.length).toBe(89);
    expect(T.muscleMap.has("leftLowerArm.twist")).toBe(false);
    expect(T.muscleMap.has("leftLowerArm.flexion")).toBe(true);
    const l = T.muscleMap.get("leftLowerArmTwist.twist")!;
    const r = T.muscleMap.get("rightLowerArmTwist.twist")!;
    const d = defaultProfile.muscleMap.get("leftLowerArm.twist")!;
    expect([l.axis, l.minDeg, l.maxDeg]).toEqual([d.axis, d.minDeg, d.maxDeg]);
    // right = (x, -y, -z) of left
    expect(r.axis[0]).toBeCloseTo(l.axis[0], 12);
    expect(r.axis[1]).toBeCloseTo(-l.axis[1], 12);
    expect(r.axis[2]).toBeCloseTo(-l.axis[2], 12);
    // profile order: LowerArm, LowerArmTwist, Hand (each left bone followed by its right mirror)
    const order = T.bones.map((b) => b.bone);
    expect(order.indexOf("leftLowerArmTwist")).toBe(order.indexOf("leftLowerArm") + 2);
    expect(order.indexOf("leftHand")).toBe(order.indexOf("leftLowerArmTwist") + 2);
    // every other muscle is the same as synkai.default/0.1
    for (const m of defaultProfile.muscleMap.values()) {
      if (m.name.endsWith("LowerArm.twist")) continue;
      expect(T.muscleMap.get(m.name), m.name).toMatchObject({ axis: m.axis, minDeg: m.minDeg, maxDeg: m.maxDeg, order: m.order });
    }
  });

  it("folding the twist into the hand gives the same hand rotation as the default profile", () => {
    const folded = foldTwist(T, poseRotations(T, values));
    expect(folded.has("leftLowerArmTwist")).toBe(false);
    // default profile: LowerArm = flexion * twist; twist profile: LowerArm = flexion, Hand' = twist * hand
    const dv = { "leftLowerArm.flexion": 40, "leftLowerArm.twist": 70, "leftHand.flexion": 30, "leftHand.deviation": -15 };
    const d = poseRotations(defaultProfile, dv);
    const handWorldDefault = boneRotation(defaultProfile.boneMap.get("leftLowerArm")!, dv);
    const lowerTwist = folded.get("leftLowerArm")!;
    const a = [lowerTwist, folded.get("leftHand")!];
    const b = [handWorldDefault, d.get("leftHand")!];
    const mul = (q: readonly (readonly number[])[]) => {
      const m = new THREE.Quaternion();
      for (const x of q) m.multiply(new THREE.Quaternion(x[0], x[1], x[2], x[3]));
      return m;
    };
    expect(mul(a).angleTo(mul(b))).toBeLessThan(1e-9);
  });

  it("the folded hand decomposes back into twist + hand muscles (3-DoF, exact)", () => {
    const folded = foldTwist(T, poseRotations(T, values));
    for (const t of twistBones(T)) {
      const res = decomposeBone(foldedChildDef(T, t), folded.get(t.child)!);
      expect(res.residualDeg).toBeLessThan(1e-6);
      for (const [k, v] of Object.entries(res.values)) expect(v, k).toBeCloseTo(values[k] ?? 0, 6);
    }
  });
});

describe("lowerarm_twist box man", () => {
  const m = createBoxman(T);
  const node = (b: string) => m.getBoneNode(b)!;

  it("has LowerArmTwist between LowerArm and Hand, halfway", () => {
    for (const side of ["left", "right"]) {
      expect(node(`${side}LowerArmTwist`).parent).toBe(node(`${side}LowerArm`));
      expect(node(`${side}Hand`).parent).toBe(node(`${side}LowerArmTwist`));
      expect(node(`${side}LowerArmTwist`).position.length()).toBeCloseTo(node(`${side}Hand`).position.length(), 9);
    }
    expect(m.effective.limits.size).toBe(89);
  });

  it("hand ends up where the default box man puts it", () => {
    const d = createBoxman(defaultProfile);
    applyPose(m, values);
    applyPose(d, { "leftLowerArm.flexion": 40, "leftLowerArm.twist": 70, "leftHand.flexion": 30, "leftHand.deviation": -15, "rightLowerArm.twist": -50 });
    m.scene.updateMatrixWorld(true);
    d.scene.updateMatrixWorld(true);
    for (const b of ["leftHand", "leftMiddleDistal", "rightHand", "rightIndexDistal"]) {
      const p = m.getBoneNode(b)!.getWorldPosition(new THREE.Vector3());
      const q = d.getBoneNode(b)!.getWorldPosition(new THREE.Vector3());
      expect(p.distanceTo(q), b).toBeLessThan(1e-9);
      const qa = m.getBoneNode(b)!.getWorldQuaternion(new THREE.Quaternion());
      const qb = d.getBoneNode(b)!.getWorldQuaternion(new THREE.Quaternion());
      expect(qa.angleTo(qb), b).toBeLessThan(1e-6);
    }
  });

  it("VRMA: exported without the twist bone, read back into the twist muscle", () => {
    const buf = exportVrma(m, values);
    const r = poseFromVrma(m, buf);
    expect(r.diagnostics).toEqual([]);
    for (const [k, v] of Object.entries(values)) expect(r.muscles[k], k).toBeCloseTo(v, 2);
    // the VRMA from the twist page reads on the default page as LowerArm-free hand twist (dropped: hand has no twist)
    const json = new TextDecoder().decode(new Uint8Array(buf));
    expect(json.includes("LowerArmTwist")).toBe(false);
  });
});

/** A minimal VRM: hips -> leftLowerArm (x = 0.3) -> leftHand (x = 0.55), and a skinned forearm. */
function miniVrm(opts: { pieces?: Array<Array<[number, number, number]>> } = {}) {
  const scene = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "Hips";
  hips.position.set(0, 1, 0);
  const lower = new THREE.Bone();
  lower.name = "LowerArm_L";
  lower.position.set(0.3, 0.4, 0);
  // a raw bone with a non-identity rest rotation (VRM 1.0 allows it); the child is placed accordingly
  lower.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3);
  const hand = new THREE.Bone();
  hand.name = "Hand_L";
  hips.add(lower);
  lower.add(hand);
  scene.add(hips);
  scene.updateMatrixWorld(true);
  // put the hand at world (0.55, 1.4, 0)
  hand.position.copy(lower.worldToLocal(new THREE.Vector3(0.55, 1.4, 0)));
  scene.updateMatrixWorld(true);

  // vertices around the forearm axis (y offset 0.05) from x = 0.3 to 0.55, plus one on the hand
  const xs = [0.3, 0.3625, 0.425, 0.4875, 0.55];
  const pos: number[] = [];
  const idx: number[] = [];
  const wts: number[] = [];
  for (const x of xs) {
    pos.push(x, 1.45, 0);
    idx.push(1, 0, 0, 0);
    wts.push(1, 0, 0, 0);
  }
  pos.push(0.6, 1.45, 0);
  idx.push(2, 0, 0, 0);
  wts.push(1, 0, 0, 0);
  const g = new THREE.BufferGeometry();
  // the forearm vertices form one piece of skin along the whole forearm; extra (rigid) pieces follow
  const tris = [0, 1, 2, 2, 3, 4];
  for (const piece of opts.pieces ?? []) {
    const base = pos.length / 3;
    for (const [x, y, z] of piece) {
      pos.push(x, y, z);
      idx.push(1, 0, 0, 0);
      wts.push(1, 0, 0, 0);
    }
    tris.push(base, base + 1, base + 2);
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(wts, 4));
  g.setIndex(tris);
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  scene.add(mesh);
  mesh.bind(new THREE.Skeleton([hips, lower, hand]));

  const humanoid = new VRMHumanoid({ hips: { node: hips }, leftLowerArm: { node: lower }, leftHand: { node: hand } } as never);
  scene.add(humanoid.normalizedHumanBonesRoot);
  scene.updateMatrixWorld(true);
  return { vrm: { scene, humanoid } as unknown as VRM, mesh, lower, hand, n: xs.length };
}

describe("lowerarm_twist on a VRM (VRMC_node_constraint fallback)", () => {
  it("adds a proxy to the normalized rig, a helper bone, weights and a roll constraint", () => {
    const { vrm, mesh, lower, hand, n } = miniVrm();
    const rig = setupLowerArmTwist(vrm, T);
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    const normLower = vrm.humanoid.getNormalizedBoneNode("leftLowerArm")!;
    const normHand = vrm.humanoid.getNormalizedBoneNode("leftHand")!;
    expect(proxy.parent).toBe(normLower);
    expect(normHand.parent).toBe(proxy);
    expect(rig.getBoneNode("rightLowerArmTwist")).toBeUndefined(); // the model has no right arm
    vrm.scene.updateMatrixWorld(true);
    expect(proxy.getWorldPosition(new THREE.Vector3()).toArray().map((x) => +x.toFixed(9))).toEqual([0.425, 1.4, 0]);
    expect(normHand.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.55, 1.4, 0))).toBeLessThan(1e-9);

    // helper: child of the raw LowerArm, halfway, rest world rotation = identity (model frame)
    const helper = lower.children.find((c) => c.name === "leftLowerArmTwist")!;
    expect(helper).toBeDefined();
    expect(helper.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.425, 1.4, 0))).toBeLessThan(1e-9);
    expect(helper.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-7);
    expect(mesh.skeleton.bones.length).toBe(4);
    expect(mesh.skeleton.bones[3]).toBe(helper);

    // weights: LowerArm -> helper share grows linearly along the forearm; the hand vertex is untouched
    const si = mesh.geometry.getAttribute("skinIndex");
    const sw = mesh.geometry.getAttribute("skinWeight");
    for (let v = 0; v < n; v++) {
      const t = v / (n - 1);
      let helperW = 0, lowerW = 0, sum = 0;
      for (let c = 0; c < 4; c++) {
        const i = si.getComponent(v, c), w = sw.getComponent(v, c);
        sum += w;
        if (i === 3) helperW += w;
        if (i === 1) lowerW += w;
      }
      expect(sum).toBeCloseTo(1, 6);
      expect(helperW, `vertex ${v}`).toBeCloseTo(t, 4);
      expect(lowerW, `vertex ${v}`).toBeCloseTo(1 - t, 4);
    }
    expect([si.getX(n), sw.getX(n)]).toEqual([2, 1]);

    expect(rig.summary).toHaveLength(1);
    expect(rig.constraintJson[0]!.extensions).toEqual({
      VRMC_node_constraint: { specVersion: "1.0", constraint: { roll: { source: "Hand_L", rollAxis: "X", weight: 1 } } },
    });

    // pose: twist 60° -> raw hand rolls 60°, the helper copies the roll, the forearm skin twists gradually
    const twistQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (60 * Math.PI) / 180);
    const handRest = hand.getWorldQuaternion(new THREE.Quaternion());
    proxy.quaternion.copy(twistQ);
    rig.update(() => vrm.humanoid.update());
    expect(normHand.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-9); // restored after the update
    vrm.scene.updateMatrixWorld(true);
    const handW = hand.getWorldQuaternion(new THREE.Quaternion());
    expect(handW.angleTo(twistQ.clone().multiply(handRest))).toBeLessThan(1e-6); // world delta = twist
    expect(helper.getWorldQuaternion(new THREE.Quaternion()).angleTo(twistQ)).toBeLessThan(1e-6);

    // skinned vertex angle about the forearm axis: 0 at the elbow, 60° at the wrist, monotonic in between
    mesh.skeleton.update();
    const angles: number[] = [];
    for (let v = 0; v <= n; v++) {
      const p = mesh.getVertexPosition(v, new THREE.Vector3());
      angles.push((Math.atan2(p.z, p.y - 1.4) * 180) / Math.PI);
    }
    expect(angles[0]).toBeCloseTo(0, 6);
    expect(angles[n - 1]).toBeCloseTo(60, 4);
    expect(angles[n]).toBeCloseTo(60, 4); // hand vertex
    for (let v = 1; v < n; v++) expect(angles[v]!).toBeGreaterThan(angles[v - 1]!);
  });

  it("keeps rigid parts whole: the wrist-side part on the helper, the elbow-side part on the forearm", () => {
    // small triangles weighted only to LowerArm, around t = 0.8 and t = 0.2, off the axis by 0.07
    const wristPart: Array<[number, number, number]> = [[0.49, 1.47, 0], [0.51, 1.47, 0.01], [0.5, 1.47, -0.01]];
    const elbowPart: Array<[number, number, number]> = [[0.34, 1.47, 0], [0.36, 1.47, 0.01], [0.35, 1.47, -0.01]];
    const { vrm, mesh, n } = miniVrm({ pieces: [wristPart, elbowPart] });
    const rig = setupLowerArmTwist(vrm, T);
    expect(rig.summary[0]).toContain("固い部品 2 個は補間せず、手首側の 1 個は補助ボーン、肘側の 1 個は前腕にまるごと付ける");
    const si = mesh.geometry.getAttribute("skinIndex");
    const sw = mesh.geometry.getAttribute("skinWeight");
    const wrist = [n + 1, n + 2, n + 3];
    const elbow = [n + 4, n + 5, n + 6];
    for (const v of wrist) expect([si.getX(v), sw.getX(v)], `wrist part ${v}`).toEqual([3, 1]); // the helper, whole
    for (const v of elbow) expect([si.getX(v), sw.getX(v)], `elbow part ${v}`).toEqual([1, 1]); // LowerArm, whole
    // the skin is still blended along the forearm
    expect(sw.getX(2)).toBeCloseTo(0.5, 4);

    // posed: the parts turn rigidly (60° and 0°) and keep their shape
    const shape = (vs: number[]) => vs.map((v) => mesh.getVertexPosition(v, new THREE.Vector3()));
    const restWrist = shape(wrist);
    const restElbow = shape(elbow);
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    proxy.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (60 * Math.PI) / 180);
    rig.update(() => vrm.humanoid.update());
    vrm.scene.updateMatrixWorld(true);
    mesh.skeleton.update();
    const axisPoint = (p: THREE.Vector3) => (Math.atan2(p.z, p.y - 1.4) * 180) / Math.PI;
    const posedWrist = shape(wrist);
    const posedElbow = shape(elbow);
    expect(axisPoint(posedWrist[0]!)).toBeCloseTo(60, 4);
    expect(axisPoint(posedElbow[0]!)).toBeCloseTo(0, 6);
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
      expect(posedWrist[a]!.distanceTo(posedWrist[b]!)).toBeCloseTo(restWrist[a]!.distanceTo(restWrist[b]!), 6);
      expect(posedElbow[a]!.distanceTo(posedElbow[b]!)).toBeCloseTo(restElbow[a]!.distanceTo(restElbow[b]!), 6);
    }
  });

  it("treats a long single-influence piece (a sleeve) as skin, not as a rigid part", () => {
    const sleeve: Array<[number, number, number]> = [[0.31, 1.47, 0], [0.54, 1.47, 0.01], [0.42, 1.47, -0.01]];
    const { vrm, mesh, n } = miniVrm({ pieces: [sleeve] });
    const rig = setupLowerArmTwist(vrm, T);
    expect(rig.summary[0]).not.toContain("固い部品");
    const sw = mesh.geometry.getAttribute("skinWeight");
    expect(sw.getX(n + 1)).toBeCloseTo(1 - 0.04, 4); // t = 0.04: mostly still on LowerArm
  });

  it("the folded hand rotation matches applyPose's twist muscle", () => {
    const q = boneRotation(T.boneMap.get("leftLowerArmTwist")!, { "leftLowerArmTwist.twist": 60 });
    const twistQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (60 * Math.PI) / 180);
    expect(quatApproxEqual(q, [twistQ.x, twistQ.y, twistQ.z, twistQ.w], 1e-12)).toBe(true);
  });
});

/**
 * Like miniVrm, but with a non-humanoid node "forearm.twist" between LowerArm and Hand (as in models that
 * carry their own, undriven forearm twist bone): the Hand is its child and most of the forearm skin is on it.
 */
function miniVrmWithIntermediate() {
  const scene = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "Hips";
  hips.position.set(0, 1, 0);
  const lower = new THREE.Bone();
  lower.name = "LowerArm_L";
  lower.position.set(0.3, 0.4, 0);
  lower.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3);
  const mid = new THREE.Bone();
  mid.name = "forearm.twist.L";
  const hand = new THREE.Bone();
  hand.name = "Hand_L";
  hips.add(lower);
  lower.add(mid);
  mid.add(hand);
  scene.add(hips);
  scene.updateMatrixWorld(true);
  // the intermediate node a quarter of the way down, with a small rest rotation of its own
  mid.position.copy(lower.worldToLocal(new THREE.Vector3(0.3625, 1.4, 0)));
  mid.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.05);
  scene.updateMatrixWorld(true);
  hand.position.copy(mid.worldToLocal(new THREE.Vector3(0.55, 1.4, 0)));
  scene.updateMatrixWorld(true);

  // skeleton [hips 0, lower 1, hand 2, mid 3]: the elbow vertex on LowerArm, one shared, the rest on the
  // intermediate node, plus one on the hand
  const xs = [0.3, 0.3625, 0.425, 0.4875, 0.55];
  const joints = [[1, 0], [1, 3], [3, 0], [3, 0], [3, 0]];
  const weights = [[1, 0], [0.5, 0.5], [1, 0], [1, 0], [1, 0]];
  const pos: number[] = [];
  const idx: number[] = [];
  const wts: number[] = [];
  xs.forEach((x, i) => {
    pos.push(x, 1.45, 0);
    idx.push(joints[i]![0]!, joints[i]![1]!, 0, 0);
    wts.push(weights[i]![0]!, weights[i]![1]!, 0, 0);
  });
  pos.push(0.6, 1.45, 0);
  idx.push(2, 0, 0, 0);
  wts.push(1, 0, 0, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(wts, 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  scene.add(mesh);
  mesh.bind(new THREE.Skeleton([hips, lower, hand, mid]));

  const humanoid = new VRMHumanoid({ hips: { node: hips }, leftLowerArm: { node: lower }, leftHand: { node: hand } } as never);
  scene.add(humanoid.normalizedHumanBonesRoot);
  scene.updateMatrixWorld(true);
  return { vrm: { scene, humanoid } as unknown as VRM, mesh, lower, mid, hand, n: xs.length };
}

describe("lowerarm_twist on a VRM with its own node between LowerArm and Hand", () => {
  it("puts the helper under the Hand's parent and ramps that node's weights too", () => {
    const { vrm, mesh, mid, hand, n } = miniVrmWithIntermediate();
    const rig = setupLowerArmTwist(vrm, T);
    const helper = mid.children.find((c) => c.name === "leftLowerArmTwist")!;
    expect(helper).toBeDefined();
    expect(helper.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0.425, 1.4, 0))).toBeLessThan(1e-9);
    expect(helper.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-7);
    expect(mesh.skeleton.bones[4]).toBe(helper);
    expect(rig.summary[0]).toContain("forearm.twist.L");

    // weights: LowerArm + intermediate merged, then the helper's share grows linearly along the forearm
    const si = mesh.geometry.getAttribute("skinIndex");
    const sw = mesh.geometry.getAttribute("skinWeight");
    for (let v = 0; v < n; v++) {
      const t = v / (n - 1);
      let helperW = 0, forearmW = 0;
      for (let c = 0; c < 4; c++) {
        const i = si.getComponent(v, c), w = sw.getComponent(v, c);
        if (i === 4) helperW += w;
        if (i === 1 || i === 3) forearmW += w;
      }
      expect(helperW, `vertex ${v}`).toBeCloseTo(t, 4);
      expect(forearmW, `vertex ${v}`).toBeCloseTo(1 - t, 4);
    }

    // constraint mode: the hand rolls 60°, the helper copies the roll exactly, the skin twists gradually
    rig.constraintEnabled = true;
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    const twistQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (60 * Math.PI) / 180);
    const handRest = hand.getWorldQuaternion(new THREE.Quaternion());
    proxy.quaternion.copy(twistQ);
    rig.update(() => vrm.humanoid.update());
    vrm.scene.updateMatrixWorld(true);
    expect(hand.getWorldQuaternion(new THREE.Quaternion()).angleTo(twistQ.clone().multiply(handRest))).toBeLessThan(1e-6);
    expect(helper.getWorldQuaternion(new THREE.Quaternion()).angleTo(twistQ)).toBeLessThan(1e-6);
    mesh.skeleton.update();
    const angles: number[] = [];
    for (let v = 0; v <= n; v++) {
      const p = mesh.getVertexPosition(v, new THREE.Vector3());
      angles.push((Math.atan2(p.z, p.y - 1.4) * 180) / Math.PI);
    }
    expect(angles[0]).toBeCloseTo(0, 6);
    expect(angles[n - 1]).toBeCloseTo(60, 4);
    expect(angles[n]).toBeCloseTo(60, 4);
    for (let v = 1; v < n; v++) expect(angles[v]!).toBeGreaterThan(angles[v - 1]!);
  });
});

/**
 * Like miniVrm, plus the model's own twist bone "LowerArmTwist_L": a sibling of the Hand under LowerArm,
 * halfway, its local Y along the forearm (tilted by `tiltDeg` about Z), with authored weights growing
 * from the elbow to the wrist.
 */
function miniVrmWithOwnTwist(tiltDeg = 0) {
  const scene = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "Hips";
  hips.position.set(0, 1, 0);
  const lower = new THREE.Bone();
  lower.name = "LowerArm_L";
  lower.position.set(0.3, 0.4, 0);
  lower.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.3);
  const hand = new THREE.Bone();
  hand.name = "Hand_L";
  const twist = new THREE.Bone();
  twist.name = "LowerArmTwist_L";
  hips.add(lower);
  lower.add(hand, twist);
  scene.add(hips);
  scene.updateMatrixWorld(true);
  hand.position.copy(lower.worldToLocal(new THREE.Vector3(0.55, 1.4, 0)));
  twist.position.copy(lower.worldToLocal(new THREE.Vector3(0.425, 1.4, 0)));
  // world rotation: +90° (+ tilt) about Z, so local Y points along world -X (the forearm, up to sign)
  const world = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), ((90 + tiltDeg) * Math.PI) / 180);
  twist.quaternion.copy(lower.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
  scene.updateMatrixWorld(true);

  // skeleton [hips 0, lower 1, hand 2, twist 3]
  const xs = [0.3, 0.3625, 0.425, 0.4875, 0.55];
  const pos: number[] = [];
  const idx: number[] = [];
  const wts: number[] = [];
  xs.forEach((x, i) => {
    const s = i / (xs.length - 1);
    pos.push(x, 1.45, 0);
    idx.push(1, 3, 0, 0);
    wts.push(1 - s, s, 0, 0);
  });
  pos.push(0.6, 1.45, 0);
  idx.push(2, 0, 0, 0);
  wts.push(1, 0, 0, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(idx, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(wts, 4));
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial());
  scene.add(mesh);
  mesh.bind(new THREE.Skeleton([hips, lower, hand, twist]));

  const humanoid = new VRMHumanoid({ hips: { node: hips }, leftLowerArm: { node: lower }, leftHand: { node: hand } } as never);
  scene.add(humanoid.normalizedHumanBonesRoot);
  scene.updateMatrixWorld(true);
  const index = new Map<THREE.Object3D, number>([[hips, 0], [lower, 1], [hand, 2], [twist, 3]]);
  return { vrm: { scene, humanoid } as unknown as VRM, mesh, lower, hand, twist, n: xs.length, nodeIndex: (o: THREE.Object3D) => index.get(o) };
}

/** Twist angle of the skinned forearm vertices about the forearm axis (y = 1.4, z = 0), in degrees. */
function skinTwistDeg(mesh: THREE.SkinnedMesh, count: number): number[] {
  mesh.skeleton.update();
  const out: number[] = [];
  for (let v = 0; v < count; v++) {
    const p = mesh.getVertexPosition(v, new THREE.Vector3());
    out.push((Math.atan2(p.z, p.y - 1.4) * 180) / Math.PI);
  }
  return out;
}

describe("lowerarm_twist on a VRM with its own twist bone", () => {
  const twistQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (60 * Math.PI) / 180);

  it("puts a roll constraint on the model's twist bone: no node added, weights as authored", () => {
    const { vrm, mesh, lower, twist, n, nodeIndex } = miniVrmWithOwnTwist();
    const before = Array.from(mesh.geometry.getAttribute("skinWeight").array);
    const json = { nodes: [{}, {}, {}, { name: "LowerArmTwist_L" }], skins: [{ joints: [0, 1, 2, 3] }], extensionsUsed: [] };
    const rig = setupLowerArmTwist(vrm, T, nodeIndex, false, json);
    expect(lower.children.map((c) => c.name).sort()).toEqual(["Hand_L", "LowerArmTwist_L"]);
    expect(mesh.skeleton.bones).toHaveLength(4);
    expect(Array.from(mesh.geometry.getAttribute("skinWeight").array)).toEqual(before);
    expect(rig.summary[0]).toContain("既存ノード LowerArmTwist_L に roll constraint（source leftHand, Y, weight 1）");
    expect(rig.constraintJson[0]!.extensions).toEqual({
      VRMC_node_constraint: { specVersion: "1.0", constraint: { roll: { source: 2, rollAxis: "Y", weight: 1 } } },
    });
    const x = rig.gltfExcerpt;
    expect(x).toContain(`"extensionsUsed": [ …, "VRMC_node_constraint" ]`);
    expect(x).toContain("/* 3: LowerArmTwist_L（既存。constraint を追加） */ {");
    expect(x).toContain(`"constraint": { "roll": { "source": 2 /* Hand_L */, "rollAxis": "Y", "weight": 1 } }`);
    expect(x).not.toContain("(追加)");
    expect(x).not.toContain('"skins"');
    expect(x).not.toContain('"meshes"');

    // the twist bone rolls with the hand (constraint) or with the twist value (direct): the same result
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    const rest = twist.getWorldQuaternion(new THREE.Quaternion());
    for (const on of [true, false]) {
      rig.constraintEnabled = on;
      proxy.quaternion.copy(twistQ);
      rig.update(() => vrm.humanoid.update());
      vrm.scene.updateMatrixWorld(true);
      expect(twist.getWorldQuaternion(new THREE.Quaternion()).angleTo(twistQ.clone().multiply(rest)), `constraint ${on}`).toBeLessThan(1e-6);
      const a = skinTwistDeg(mesh, n + 1);
      expect(a[0]).toBeCloseTo(0, 6);
      expect(a[n - 1]).toBeCloseTo(60, 4);
      expect(a[n]).toBeCloseTo(60, 4);
      for (let v = 1; v < n; v++) expect(a[v]!).toBeGreaterThan(a[v - 1]!);
    }
  });

  it("falls back to adding a helper when the bone's axes are off the forearm", () => {
    const { vrm, lower, nodeIndex } = miniVrmWithOwnTwist(30);
    const rig = setupLowerArmTwist(vrm, T, nodeIndex);
    expect(lower.children.map((c) => c.name)).toContain("leftLowerArmTwist");
    expect(rig.summary[0]).toContain("補助ノード");
  });

  it("uses a roll constraint the model already has as is", () => {
    const { vrm, mesh, twist, nodeIndex } = miniVrmWithOwnTwist();
    const roll = { source: 2, rollAxis: "Y", weight: 0.5 };
    const json = { nodes: [{}, {}, {}, { name: "LowerArmTwist_L", extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { roll } } } }], extensionsUsed: ["VRMC_node_constraint"] };
    const rig = setupLowerArmTwist(vrm, T, nodeIndex, false, json);
    expect(mesh.skeleton.bones).toHaveLength(4);
    expect(rig.summary[0]).toContain("既存ノード LowerArmTwist_L の roll constraint（source leftHand, Y, weight 0.5）をそのまま使います");
    expect(rig.gltfExcerpt).toContain("glTF の変更なし");
    // constraint mode: the model's own manager runs it (in vrm.update), not this rig
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    const rest = twist.quaternion.clone();
    rig.constraintEnabled = true;
    proxy.quaternion.copy(twistQ);
    rig.update(() => vrm.humanoid.update());
    expect(twist.quaternion.angleTo(rest)).toBeLessThan(1e-6);
  });

  it("does not use a bone driven by another constraint", () => {
    const { vrm, lower, nodeIndex } = miniVrmWithOwnTwist();
    const json = { nodes: [{}, {}, {}, { extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { rotation: { source: 1 } } } } }] };
    const rig = setupLowerArmTwist(vrm, T, nodeIndex, false, json);
    expect(lower.children.map((c) => c.name)).toContain("leftLowerArmTwist");
    expect(rig.summary[0]).toContain("補助ノード");
  });
});

describe("glTF JSON excerpt of the setup", () => {
  it("lists the added node after the model's nodes, its parent, the skin and the constraint", () => {
    const { vrm, lower, hand } = miniVrm();
    // node indices as a loader would give them: hips 0, lower 1, hand 2; 5 nodes in the file, one skin
    const index = new Map<THREE.Object3D, number>([[lower, 1], [hand, 2]]);
    const json = { nodes: [{}, {}, {}, {}, {}], skins: [{ joints: [0, 1, 2] }, { joints: [3] }], extensionsUsed: ["VRMC_vrm"] };
    const rig = setupLowerArmTwist(vrm, T, (o) => index.get(o), false, json);
    const x = rig.gltfExcerpt;
    expect(x).toContain(`"extensionsUsed": [ …, "VRMC_node_constraint" ]`);
    expect(x).toContain(`/* 1: LowerArm_L */ { …, "children": [ …, 5 ] }`);
    expect(x).toContain(`/* 5 (追加) */ {`);
    expect(x).toContain(`"name": "leftLowerArmTwist"`);
    expect(x).toContain(`"constraint": { "roll": { "source": 2 /* Hand_L */, "rollAxis": "X", "weight": 1 } }`);
    expect(x).toContain(`/* 0 */ { …, "joints": [ …, 5 ] }`);
    expect(x).not.toContain("/* 1 */ {"); // the other skin does not use the forearm
    // translation / rotation: the helper's local transform under LowerArm (4 decimals)
    const helper = lower.children.find((c) => c.name === "leftLowerArmTwist")!;
    const r4 = (v: number) => String(Math.round(v * 1e4) / 1e4 || 0);
    expect(x).toContain(`"translation": [${helper.position.toArray().map(r4).join(", ")}]`);
    expect(x).toContain(`"rotation": [${helper.quaternion.toArray().map(r4).join(", ")}]`);
  });

  it("omits extensionsUsed when the model already uses VRMC_node_constraint", () => {
    const { vrm } = miniVrm();
    const rig = setupLowerArmTwist(vrm, T, () => undefined, false, { extensionsUsed: ["VRMC_node_constraint"] });
    expect(rig.gltfExcerpt).not.toContain("extensionsUsed");
    expect(rig.gltfExcerpt).toContain(`"source": "Hand_L"`); // no index known: the name
  });
});

describe("VRMC_node_constraint mode (hand roll propagates to the forearm)", () => {
  const C = constraintControlProfile(T);
  const wq = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion());

  it("control profile: no twist bone, the hand has twist / flexion / deviation, same muscle names", () => {
    expect(C.id).toBe(T.id);
    expect(C.boneMap.has("leftLowerArmTwist")).toBe(false);
    expect(C.boneMap.get("leftHand")!.muscles.map((m) => m.name)).toEqual(["leftLowerArmTwist.twist", "leftHand.flexion", "leftHand.deviation"]);
    expect(new Set(C.muscleNames)).toEqual(new Set(T.muscleNames));
  });

  it("splitRoll: twist about the axis, and twist * rest = q", () => {
    const q = boneRotation(C.boneMap.get("leftHand")!, values);
    const [roll, rest] = splitRoll(q, [1, 0, 0]);
    expect(roll[1]).toBe(0);
    expect(roll[2]).toBe(0);
    const t = new THREE.Quaternion(...roll).multiply(new THREE.Quaternion(...rest));
    expect(t.angleTo(new THREE.Quaternion(...q))).toBeLessThan(1e-6); // angleTo: acos precision
    // no hand bend: the roll is the twist muscle itself
    const [r2] = splitRoll(boneRotation(C.boneMap.get("leftHand")!, { "leftLowerArmTwist.twist": 70 }), [1, 0, 0]);
    expect((2 * Math.atan2(r2[0], r2[3]) * 180) / Math.PI).toBeCloseTo(70, 9);
  });

  it("box man: switching keeps the hand's world rotation; on = the twist bone takes the hand's roll", () => {
    const off = createBoxman(T);
    const on = createBoxman(T);
    setTwistConstraint(on, T, true);
    expect(on.effective.profile.boneMap.has("leftLowerArmTwist")).toBe(false);
    expect(on.gizmoParent!("leftHand")).toBe(on.getBoneNode("leftLowerArm"));
    // the twist bone's box turns gray (not driven directly), and back on off
    const boxColor = (m: typeof on, b: string) => {
      const box = m.getBoneNode(b)!.children.find((c) => (c as THREE.Mesh).isMesh && c.userData.bone === b && (c as THREE.Mesh).geometry.type === "BoxGeometry") as THREE.Mesh;
      return (box.material as THREE.MeshStandardMaterial).color.getHexString();
    };
    expect(boxColor(on, "leftLowerArmTwist")).not.toBe(boxColor(off, "leftLowerArmTwist"));
    expect(boxColor(on, "leftLowerArm")).toBe(boxColor(off, "leftLowerArm"));
    applyPose(off, values);
    applyPose(on, values);
    off.scene.updateMatrixWorld(true);
    on.scene.updateMatrixWorld(true);
    for (const b of ["leftHand", "leftIndexDistal", "rightHand"]) {
      expect(wq(on.getBoneNode(b)!).angleTo(wq(off.getBoneNode(b)!)), b).toBeLessThan(1e-6);
      expect(on.getBoneNode(b)!.getWorldPosition(new THREE.Vector3()).distanceTo(off.getBoneNode(b)!.getWorldPosition(new THREE.Vector3())), b).toBeLessThan(1e-9);
    }
    const tw = on.getBoneNode("leftLowerArmTwist")!.quaternion;
    const [roll] = splitRoll(boneRotation(C.boneMap.get("leftHand")!, values), [1, 0, 0]);
    expect(tw.angleTo(new THREE.Quaternion(...roll))).toBeLessThan(1e-9);
    // with the hand bent, the propagated roll differs from the twist muscle (constraint semantics)
    expect(Math.abs((tw.angleTo(new THREE.Quaternion()) * 180) / Math.PI - 70)).toBeGreaterThan(0.1);

    // and back off: the twist bone has its own value again
    setTwistConstraint(on, T, false);
    applyPose(on, values);
    expect(on.getBoneNode("leftLowerArmTwist")!.quaternion.angleTo(off.getBoneNode("leftLowerArmTwist")!.quaternion)).toBeLessThan(1e-6);
    expect(on.gizmoParent).toBeUndefined();
    expect(boxColor(on, "rightLowerArmTwist")).toBe(boxColor(off, "rightLowerArmTwist"));
  });

  it("box man: the hand's joint is a 3-DOF ball in the constraint mode, crossed cylinders otherwise", () => {
    const m = createBoxman(T);
    const jointsOf = (b: string) => {
      const out: string[] = [];
      m.scene.traverse((o) => {
        const g = (o as THREE.Mesh).geometry;
        if ((o as THREE.Mesh).isMesh && o.userData.bone === b && g.type !== "BoxGeometry") out.push(g.type);
      });
      return out.sort();
    };
    const cylinders = ["CylinderGeometry", "CylinderGeometry"];
    for (const side of ["left", "right"]) expect(jointsOf(`${side}Hand`)).toEqual(cylinders);
    const twistBefore = jointsOf("leftLowerArmTwist");
    setTwistConstraint(m, T, true);
    for (const side of ["left", "right"]) expect(jointsOf(`${side}Hand`)).toEqual(["SphereGeometry"]);
    expect(jointsOf("leftLowerArmTwist")).toEqual(twistBefore); // unchanged (collar)
    expect(jointsOf("leftLowerArm")).toEqual(["CylinderGeometry"]); // other bones unchanged
    setTwistConstraint(m, T, false);
    for (const side of ["left", "right"]) expect(jointsOf(`${side}Hand`)).toEqual(cylinders);
  });

  it("VRMA round trip in the constraint mode", () => {
    const on = createBoxman(T);
    setTwistConstraint(on, T, true);
    const r = poseFromVrma(on, exportVrma(on, values));
    expect(r.diagnostics).toEqual([]);
    for (const [k, v] of Object.entries(values)) expect(r.muscles[k], k).toBeCloseTo(v, 2);
  });

  it("VRM: off drives the helper by the twist value, on by the roll constraint (= the proxy's roll)", () => {
    const { vrm, lower } = miniVrm();
    const rig = setupLowerArmTwist(vrm, T);
    const helper = lower.children.find((c) => c.name === "leftLowerArmTwist")!;
    const proxy = rig.getBoneNode("leftLowerArmTwist")!;
    const normHand = vrm.humanoid.getNormalizedBoneNode("leftHand")!;
    const twist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (70 * Math.PI) / 180);
    // flexion then deviation: a bend about one axis alone would be pure swing and keep the roll exact
    const bend = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 0, -1), (40 * Math.PI) / 180)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, -1, 0), (-25 * Math.PI) / 180));

    // off: twist bone 70°, hand bent 30° -> helper rolls exactly 70°
    rig.constraintEnabled = false;
    proxy.quaternion.copy(twist);
    normHand.quaternion.copy(bend);
    rig.update(() => vrm.humanoid.update());
    vrm.scene.updateMatrixWorld(true);
    expect(wq(helper).angleTo(twist)).toBeLessThan(1e-6);
    const handOff = wq(vrm.humanoid.getRawBoneNode("leftHand")!);

    // on: the same hand rotation, split as applyPose does; the helper follows by the constraint
    const folded: [number, number, number, number] = (() => {
      const q = twist.clone().multiply(bend);
      return [q.x, q.y, q.z, q.w];
    })();
    const [roll, rest] = splitRoll(folded, [1, 0, 0]);
    rig.constraintEnabled = true;
    proxy.quaternion.set(...roll);
    normHand.quaternion.set(...rest);
    rig.update(() => vrm.humanoid.update());
    vrm.scene.updateMatrixWorld(true);
    expect(wq(vrm.humanoid.getRawBoneNode("leftHand")!).angleTo(handOff)).toBeLessThan(1e-6); // same hand
    expect(wq(helper).angleTo(new THREE.Quaternion(...roll))).toBeLessThan(1e-6);
    expect(wq(helper).angleTo(twist)).toBeGreaterThan(1e-3); // the roll is not the 70° twist
  });
});
