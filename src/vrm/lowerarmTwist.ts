import * as THREE from "three";
import { VRMNodeConstraintManager, VRMRollConstraint, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import type { Profile } from "../muscles/profile";
import { twistBones, type TwistBone } from "../muscles/twist";

/**
 * lowerarm_twist experiment on a loaded VRM (lowerarm_twist/README.md, not part of the spec).
 *
 * VRM humanoid has no forearm twist bone, so this sets up, at load time, what a model would carry
 * as the VRMC_node_constraint-1.0 fallback:
 *
 * - raw rig: a helper bone "<side>LowerArmTwist" under the raw LowerArm, halfway to the Hand, with its
 *   rest world rotation aligned to the model frame (so its local X is the spec's twist axis);
 * - skin: on the forearm, part of each vertex's LowerArm weight moves to the helper, growing linearly
 *   from 0 at the elbow to all of it at the wrist;
 * - constraint: a roll constraint (source: raw Hand, rollAxis X, weight 1) makes the helper copy the
 *   hand's roll, so the skin twists gradually along the forearm instead of only at the wrist.
 *
 * `constraintEnabled` switches how the helper is driven: true = by the roll constraint (what a VRM
 * player does); false = directly by the twist bone's rotation, as if the helper were a real
 * lowerarm_twist humanoid bone.
 *
 * On the pose side, the profile's twist bone exists as a proxy node in the normalized rig
 * (LowerArm -> proxy -> Hand), so the gizmo and picking see the same hierarchy as on the box man.
 * The raw rig only has LowerArm -> Hand, so before each vrm.update() the twist is folded into the
 * hand's normalized rotation (q_hand' = q_twist * q_hand), the VRM-facing form; then the constraint
 * spreads it back over the forearm skin.
 */
export interface LowerArmTwistRig {
  /** Normalized proxy node of a twist bone, or undefined for other bones. */
  getBoneNode(bone: string): THREE.Object3D | undefined;
  /** Wraps vrm.update(dt): fold, update, unfold, then drive the helpers (constraint or direct). */
  update(vrmUpdate: () => void): void;
  /** true: helpers follow the hand by the roll constraint; false: helpers copy the twist bone. */
  constraintEnabled: boolean;
  /** One line per side, for the UI. */
  readonly summary: string[];
  /** The VRMC_node_constraint-1.0 extension each helper node would carry in the glTF. */
  readonly constraintJson: Array<{ node: string; extensions: unknown }>;
}

interface Side {
  def: TwistBone;
  proxy: THREE.Object3D;
  normHand: THREE.Object3D;
  savedHand: THREE.Quaternion;
  helper: THREE.Bone;
  helperRest: THREE.Quaternion;
}

/**
 * Must be called right after loading (rest pose), after VRMUtils.combineSkeletons.
 * `nodeIndex` maps a raw node to its glTF node index (for the constraint JSON), if known.
 */
export function setupLowerArmTwist(
  vrm: VRM,
  profile: Profile,
  nodeIndex: (o: THREE.Object3D) => number | undefined = () => undefined,
  /** VRM 0.x turned to face +Z: the normalized frame is the world frame turned 180° about Y. */
  turnedY180 = false,
): LowerArmTwistRig {
  const sides: Side[] = [];
  const proxies = new Map<string, THREE.Object3D>();
  const manager = new VRMNodeConstraintManager();
  const summary: string[] = [];
  const constraintJson: LowerArmTwistRig["constraintJson"] = [];
  /** raw LowerArm -> helper bone */
  const helpers = new Map<THREE.Object3D, { helper: THREE.Bone; rawHand: THREE.Object3D; name: string }>();

  vrm.scene.updateMatrixWorld(true);
  for (const def of twistBones(profile)) {
    const h = vrm.humanoid;
    const normLower = h.getNormalizedBoneNode(def.parent as VRMHumanBoneName);
    const normHand = h.getNormalizedBoneNode(def.child as VRMHumanBoneName);
    const rawLower = h.getRawBoneNode(def.parent as VRMHumanBoneName);
    const rawHand = h.getRawBoneNode(def.child as VRMHumanBoneName);
    if (!normLower || !normHand || !rawLower || !rawHand || normHand.parent !== normLower) continue;

    // normalized rig: LowerArm -> proxy (halfway) -> Hand
    const proxy = new THREE.Object3D();
    proxy.name = `Normalized_${def.twist}`;
    const mid = normHand.position.clone().multiplyScalar(0.5);
    proxy.position.copy(mid);
    normLower.add(proxy);
    proxy.add(normHand);
    normHand.position.sub(mid);
    proxies.set(def.twist, proxy);

    // raw rig: helper bone under LowerArm, halfway to Hand, rest world rotation = model frame
    const elbow = rawLower.getWorldPosition(new THREE.Vector3());
    const wrist = rawHand.getWorldPosition(new THREE.Vector3());
    const helperWorld = new THREE.Matrix4().makeTranslation(elbow.clone().add(wrist).multiplyScalar(0.5));
    const local = rawLower.matrixWorld.clone().invert().multiply(helperWorld);
    const helper = new THREE.Bone();
    helper.name = def.twist;
    local.decompose(helper.position, helper.quaternion, helper.scale);
    rawLower.add(helper);
    helper.updateMatrixWorld(true);
    helpers.set(rawLower, { helper, rawHand, name: def.twist });
    sides.push({ def, proxy, normHand, savedHand: new THREE.Quaternion(), helper, helperRest: helper.quaternion.clone() });

    const c = new VRMRollConstraint(helper, rawHand);
    c.rollAxis = "X";
    c.weight = 1;
    manager.addConstraint(c);

    const src = nodeIndex(rawHand);
    constraintJson.push({
      node: `${def.twist}（${rawLower.name} の子、${rawHand.name} との中点）`,
      extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { roll: { source: src ?? rawHand.name, rollAxis: "X", weight: 1 } } } },
    });
  }
  manager.setInitState();

  const moved = reweightSkins(vrm.scene, helpers);
  for (const s of sides) {
    const n = moved.get(s.def.twist) ?? 0;
    summary.push(`${s.def.twist}: 補助ノード + roll constraint（source ${s.def.child}, X, weight 1）、ウェイト移動 ${n} 頂点`);
  }

  const delta = new THREE.Quaternion();
  const rig: LowerArmTwistRig = {
    getBoneNode: (bone) => proxies.get(bone),
    constraintEnabled: false,
    update(vrmUpdate) {
      for (const s of sides) {
        s.savedHand.copy(s.normHand.quaternion);
        s.normHand.quaternion.premultiply(s.proxy.quaternion);
      }
      vrmUpdate();
      for (const s of sides) s.normHand.quaternion.copy(s.savedHand);
      if (rig.constraintEnabled) {
        manager.update();
      } else {
        // The helper's rest frame is the world frame, so its local delta is the twist in the world frame.
        for (const s of sides) {
          const q = s.proxy.quaternion;
          delta.set(turnedY180 ? -q.x : q.x, q.y, turnedY180 ? -q.z : q.z, q.w);
          s.helper.quaternion.copy(s.helperRest).multiply(delta);
        }
      }
    },
    summary,
    constraintJson,
  };
  return rig;
}

/**
 * Move part of the LowerArm skin weight to the helper bones. For a vertex at t ∈ [0, 1] along
 * elbow -> wrist (bind pose), weight w on LowerArm becomes w(1 - t) on LowerArm and w·t on the helper.
 * Skeletons that contain a LowerArm get the helper appended (inverse bind matrix derived from the
 * LowerArm's). Returns the number of changed vertices per helper name.
 */
export function reweightSkins(
  root: THREE.Object3D,
  helpers: ReadonlyMap<THREE.Object3D, { helper: THREE.Bone; rawHand: THREE.Object3D; name: string }>,
): Map<string, number> {
  const counts = new Map<string, number>();
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });

  /** old skeleton -> new skeleton and, per helper, its bone index and the ramp (bind space) */
  const rebuilt = new Map<THREE.Skeleton, { skeleton: THREE.Skeleton; ramps: Array<{ lower: number; helper: number; elbow: THREE.Vector3; wrist: THREE.Vector3; name: string }> }>();
  for (const mesh of meshes) {
    const old = mesh.skeleton;
    if (rebuilt.has(old)) continue;
    const bones = [...old.bones];
    const inverses = old.boneInverses.map((m) => m.clone());
    const ramps: Array<{ lower: number; helper: number; elbow: THREE.Vector3; wrist: THREE.Vector3; name: string }> = [];
    for (const [rawLower, { helper, rawHand, name }] of helpers) {
      const li = bones.indexOf(rawLower as THREE.Bone);
      if (li < 0) continue;
      // helper_bind_world = lower_bind_world * helper_local  =>  inverse = helper_local⁻¹ * lower_inverse
      const helperLocal = new THREE.Matrix4().compose(helper.position, helper.quaternion, helper.scale);
      const hInv = helperLocal.clone().invert().multiply(inverses[li]!);
      const hi = bones.length;
      bones.push(helper);
      inverses.push(hInv);
      const lowerBind = inverses[li]!.clone().invert();
      const elbow = new THREE.Vector3().setFromMatrixPosition(lowerBind);
      const handIndex = bones.indexOf(rawHand as THREE.Bone);
      const wrist =
        handIndex >= 0
          ? new THREE.Vector3().setFromMatrixPosition(inverses[handIndex]!.clone().invert())
          : new THREE.Vector3().setFromMatrixPosition(hInv.clone().invert()).multiplyScalar(2).sub(elbow);
      ramps.push({ lower: li, helper: hi, elbow, wrist, name });
    }
    rebuilt.set(old, { skeleton: ramps.length ? new THREE.Skeleton(bones, inverses) : old, ramps });
  }

  const done = new Set<THREE.BufferGeometry>();
  const p = new THREE.Vector3();
  for (const mesh of meshes) {
    const entry = rebuilt.get(mesh.skeleton)!;
    if (entry.ramps.length === 0) continue;
    const geom = mesh.geometry;
    if (!done.has(geom)) {
      done.add(geom);
      let skinIndex = geom.getAttribute("skinIndex") as THREE.BufferAttribute;
      const skinWeight = geom.getAttribute("skinWeight") as THREE.BufferAttribute;
      const position = geom.getAttribute("position") as THREE.BufferAttribute;
      if (!skinIndex || !skinWeight || !position) continue;
      const maxIndex = entry.skeleton.bones.length - 1;
      if (skinIndex.array instanceof Uint8Array && maxIndex > 255) {
        const wide = new THREE.Uint16BufferAttribute(skinIndex.count * 4, 4);
        for (let i = 0; i < skinIndex.count; i++) wide.setXYZW(i, skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i));
        geom.setAttribute("skinIndex", wide);
        skinIndex = wide;
      }
      for (const r of entry.ramps) {
        const d = r.wrist.clone().sub(r.elbow);
        const dd = d.lengthSq();
        if (dd < 1e-12) continue;
        let n = 0;
        for (let v = 0; v < position.count; v++) {
          const idx = [skinIndex.getX(v), skinIndex.getY(v), skinIndex.getZ(v), skinIndex.getW(v)];
          const w = [skinWeight.getX(v), skinWeight.getY(v), skinWeight.getZ(v), skinWeight.getW(v)];
          const k = idx.findIndex((b, i) => b === r.lower && w[i]! > 0);
          if (k < 0) continue;
          p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix);
          const t = Math.min(1, Math.max(0, p.sub(r.elbow).dot(d) / dd));
          const share = w[k]! * t;
          if (share < 1e-4) continue;
          // a free slot, or else the smallest other influence (dropped, then renormalized)
          let j = w.findIndex((x, i) => i !== k && x === 0);
          if (j < 0) {
            j = -1;
            for (let i = 0; i < 4; i++) if (i !== k && (j < 0 || w[i]! < w[j]!)) j = i;
          }
          w[k] = w[k]! - share;
          idx[j] = r.helper;
          w[j] = share;
          const sum = w[0]! + w[1]! + w[2]! + w[3]!;
          skinIndex.setXYZW(v, idx[0]!, idx[1]!, idx[2]!, idx[3]!);
          skinWeight.setXYZW(v, w[0]! / sum, w[1]! / sum, w[2]! / sum, w[3]! / sum);
          n++;
        }
        counts.set(r.name, (counts.get(r.name) ?? 0) + n);
      }
      skinIndex.needsUpdate = true;
      skinWeight.needsUpdate = true;
    }
    if (mesh.skeleton !== entry.skeleton) mesh.bind(entry.skeleton, mesh.bindMatrix);
  }
  return counts;
}
