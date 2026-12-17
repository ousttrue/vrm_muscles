import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { applyOverrides, type EffectiveProfile, type Profile } from "../muscles/profile";
import { boneRotation, type MuscleValues } from "../muscles/compose";
import { quatTurnY180, vecTurnY180, type Quat, type Vec3 } from "../muscles/math";
import { buildVrma, type VrmaBone } from "./vrma";
import { createPickBoxes } from "./pickBoxes";
import { readVrmaFirstFrame } from "./vrmaImport";
import { decomposeBone } from "../muscles/decompose";
import { assignMuscle, type PoseContext } from "../pose/pose";
import type { PoseRoot } from "../pose/pose";
import type { Diagnostic } from "../pose/pose";
import { readMuscleExtension, type MuscleExtension } from "./extension";
import { constraintControlProfile, foldedChildDef, foldTwist, isTwistBone, splitRoll, twistBones } from "../muscles/twist";
import { setupLowerArmTwist, type LowerArmTwistRig } from "./lowerarmTwist";

/** A posable humanoid: a loaded VRM, or the built-in box man. */
export interface LoadedModel {
  /** Short description for the UI. */
  label: string;
  /** Root object to add to the scene. */
  scene: THREE.Object3D;
  /**
   * Normalized bone node: identity rotation = T-Pose, local axes aligned with the model frame.
   * null if the model lacks the bone.
   */
  getBoneNode(bone: string): THREE.Object3D | null;
  /** Optional: the bone whose geometry the ray hits first (box man). */
  pickBone?(ray: THREE.Ray): string | undefined;
  /** Optional: highlight a bone under the pointer (undefined: none). */
  setHover?(bone: string | undefined): void;
  /** Optional: highlight the selected bone (the one showing the gizmo). */
  setSelected?(bone: string | undefined): void;
  /** Optional: the profile the model is controlled with changed (box man: joint shapes follow it). */
  setControlProfile?(profile: Profile): void;
  /** Optional: show a bone as not directly driven (box man: gray). */
  setBoneInactive?(bone: string, inactive: boolean): void;
  /** Per-frame update (VRM: transfer normalized -> raw bones, spring bones, ...). */
  update(dt: number): void;
  dispose(): void;
  /** Set for VRM models. */
  vrm?: VRM;
  extension: MuscleExtension;
  effective: EffectiveProfile;
  /**
   * The bones' frame is turned 180° about Y relative to the spec frame (VRM 0.x, facing -Z). The scene is
   * rotated so the model faces +Z, and rotations / root are converted with quatTurnY180 / vecTurnY180.
   * World-space code (gizmo) must use the bones' world matrices, which already include the scene rotation.
   */
  turnedY180: boolean;
  /** Rest-pose local position of the normalized hips (used when a pose omits root.position). */
  restHipsPosition: THREE.Vector3;
  diagnostics: Diagnostic[];
  /** VRM with the lowerarm_twist profile: the generated helper nodes / constraints. */
  lowerArmTwist?: LowerArmTwistRig;
  /**
   * lowerarm_twist, VRMC_node_constraint mode (see setTwistConstraint): the twist is the hand's roll,
   * and applyPose propagates it to the twist bone as a roll constraint would.
   */
  twistPropagation?: ReadonlyArray<{ twist: string; child: string; axis: Vec3 }>;
  /** Optional: the node whose world rotation is the frame of a bone's muscles, if not its parent. */
  gizmoParent?(bone: string): THREE.Object3D | null;
}

export async function loadVrmFromFile(file: File, profile: Profile): Promise<LoadedModel> {
  const url = URL.createObjectURL(file);
  try {
    return await loadVrmFromUrl(url, profile);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function loadVrmFromUrl(url: string, profile: Profile): Promise<LoadedModel> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return modelFromGltf(await loader.loadAsync(url), profile);
}

/** A loaded model from a glTF parsed with VRMLoaderPlugin registered. */
export function modelFromGltf(gltf: GLTF, profile: Profile): LoadedModel {
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) throw new Error("This file is not a VRM (no VRMC_vrm / VRM extension found).");

  const diagnostics: Diagnostic[] = [];
  const vrm0 = vrm.meta?.metaVersion === "0";
  if (vrm0) {
    VRMUtils.rotateVRM0(vrm);
    diagnostics.push({
      severity: "warning",
      message: "VRM 0.x model: rotated 180° to face +Z and poses are converted. The spec targets VRM 1.0; T-Pose differences (e.g. thumbs) may show.",
    });
  }
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  vrm.scene.traverse((o) => (o.frustumCulled = false));

  const extension = readMuscleExtension(gltf.parser.json, profile);
  diagnostics.push(...extension.diagnostics);

  // lowerarm_twist profile: add the helper nodes, skin weights and roll constraints (at rest)
  const lowerArmTwist =
    twistBones(profile).length > 0
      ? setupLowerArmTwist(vrm, profile, (o) => gltf.parser.associations.get(o)?.nodes, vrm0, gltf.parser.json)
      : undefined;

  const getBoneNode = (bone: string) =>
    lowerArmTwist?.getBoneNode(bone) ?? vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName);
  const presentBones = new Set<string>();
  for (const b of profile.bones) {
    if (getBoneNode(b.bone)) presentBones.add(b.bone);
  }
  const effective = applyOverrides(profile, { ...extension.overrides, presentBones });
  for (const w of effective.warnings) diagnostics.push({ severity: "warning", message: w });

  const hips = vrm.humanoid.getNormalizedBoneNode("hips");
  const restHipsPosition = hips ? hips.position.clone() : new THREE.Vector3();
  // invisible box man fitted to this skeleton, for picking (built at rest, right after loading)
  const pick = createPickBoxes(["hips", ...profile.bones.map((b) => b.bone)], getBoneNode, vrm.scene);
  return {
    label: `VRM ${vrm0 ? "0.x" : "1.0"}`,
    scene: vrm.scene,
    getBoneNode,
    pickBone: (ray) => pick.pickBone(ray),
    setHover: (bone) => pick.setHover(bone),
    setSelected: (bone) => pick.setSelected(bone),
    update: lowerArmTwist ? (dt) => lowerArmTwist.update(() => vrm.update(dt)) : (dt) => vrm.update(dt),
    dispose: () => {
      pick.dispose();
      VRMUtils.deepDispose(vrm.scene);
    },
    vrm,
    extension,
    effective,
    turnedY180: vrm0,
    restHipsPosition,
    diagnostics,
    ...(lowerArmTwist ? { lowerArmTwist } : {}),
  };
}

/**
 * Write muscle values (degrees) and root to the normalized bones.
 * Disabled muscles and absent bones are treated as 0°.
 * Call model.update(delta) afterwards (VRM: transfers to the raw bones).
 */
export function applyPose(model: LoadedModel, values: MuscleValues, root?: PoseRoot): void {
  const { effective, turnedY180: vrm0 } = model;
  const enabled = (name: string) => effective.limits.has(name);
  for (const b of effective.profile.bones) {
    const node = model.getBoneNode(b.bone);
    if (!node) continue;
    let q = boneRotation(b, values, enabled);
    if (vrm0) q = quatTurnY180(q);
    node.quaternion.set(q[0], q[1], q[2], q[3]);
  }
  // VRMC_node_constraint mode: the hand carries the twist (folded); a roll constraint moves its roll
  // (swing-twist about the twist axis, weight 1) to the twist bone. The hand's world rotation is unchanged.
  for (const t of model.twistPropagation ?? []) {
    const twistNode = model.getBoneNode(t.twist);
    const hand = model.getBoneNode(t.child);
    const handDef = effective.profile.boneMap.get(t.child);
    if (!twistNode || !hand || !handDef) continue;
    let [roll, rest] = splitRoll(boneRotation(handDef, values, enabled), t.axis);
    if (vrm0) [roll, rest] = [quatTurnY180(roll), quatTurnY180(rest)];
    twistNode.quaternion.set(roll[0], roll[1], roll[2], roll[3]);
    hand.quaternion.set(rest[0], rest[1], rest[2], rest[3]);
  }
  const hips = model.getBoneNode("hips");
  if (hips) {
    // root.position is in world space; the normalized rig root sits under vrm.scene (rotated for VRM 0.x).
    const p = root?.position;
    if (p) {
      const lp = vrm0 ? vecTurnY180(p) : p;
      hips.position.set(lp[0], lp[1], lp[2]);
    } else {
      hips.position.copy(model.restHipsPosition);
    }
    const r = root?.rotation;
    if (r) {
      const lr = vrm0 ? quatTurnY180(r) : r;
      hips.quaternion.set(lr[0], lr[1], lr[2], lr[3]);
    } else {
      hips.quaternion.identity();
    }
  }
}

/**
 * lowerarm_twist profile: switch between the twist bone (off) and the VRMC_node_constraint mode (on).
 * On: the model is controlled as a VRM would be (constraintControlProfile: no twist bone, the hand
 * has twist / flexion / deviation), and the hand's roll propagates to the twist bone (applyPose; on a
 * VRM, the helper bone is driven by the roll constraint). Off: the twist bone has its own ring.
 * Muscle names are the same in both modes. No-op for profiles without twist bones.
 */
export function setTwistConstraint(model: LoadedModel, base: Profile, on: boolean): void {
  const pairs = twistBones(base);
  if (pairs.length === 0) return;
  model.effective = { ...model.effective, profile: on ? constraintControlProfile(base) : base };
  if (model.lowerArmTwist) model.lowerArmTwist.constraintEnabled = on;
  model.setControlProfile?.(model.effective.profile);
  // the twist bone only follows the hand in the constraint mode
  for (const t of pairs) model.setBoneInactive?.(t.twist, on);
  if (on) {
    model.twistPropagation = pairs.map((t) => ({ twist: t.twist, child: t.child, axis: base.muscleMap.get(`${t.twist}.twist`)!.axis }));
    const parentOf = new Map(pairs.map((t) => [t.child, t.parent]));
    // the hand's muscles (twist first) are in the LowerArm frame, not the rolled twist bone's
    model.gizmoParent = (bone) => {
      const p = parentOf.get(bone);
      return p ? model.getBoneNode(p) : null;
    };
  } else {
    delete model.twistPropagation;
    delete model.gizmoParent;
    // the twist bone is written by applyPose again; reset it in case it is disabled
    for (const t of pairs) model.getBoneNode(t.twist)?.quaternion.identity();
  }
}

/**
 * VRMA skeleton of the model: hips + every profile bone the model has, with rest translations
 * in the spec frame (T-Pose, +Z forward). Normalized bones rest with identity rotation, so a
 * translation relative to an indirect ancestor is the sum of the local positions in between.
 */
export function vrmaSkeleton(model: LoadedModel): VrmaBone[] {
  const toSpec = (v: THREE.Vector3): Vec3 => (model.turnedY180 ? vecTurnY180([v.x, v.y, v.z]) : [v.x, v.y, v.z]);
  // twist bones (lowerarm_twist) are not VRM humanoid bones: their offset goes to the child (hand)
  const names = ["hips", ...model.effective.profile.bones.map((b) => b.bone).filter((b) => !isTwistBone(b))];
  const nodeToBone = new Map<THREE.Object3D, string>();
  for (const n of names) {
    const node = model.getBoneNode(n);
    if (node) nodeToBone.set(node, n);
  }
  const out: VrmaBone[] = [];
  const done = new Set<string>();
  const visit = (bone: string) => {
    if (done.has(bone)) return;
    const node = model.getBoneNode(bone)!;
    if (bone === "hips") {
      out.push({ bone, parent: null, translation: toSpec(model.restHipsPosition) });
      done.add(bone);
      return;
    }
    const offset = node.position.clone();
    let p = node.parent;
    while (p && !nodeToBone.has(p)) {
      offset.add(p.position);
      p = p.parent;
    }
    const parent = p ? nodeToBone.get(p)! : null;
    if (!parent) return; // not under hips: skip
    visit(parent);
    out.push({ bone, parent, translation: toSpec(offset) });
    done.add(bone);
  };
  for (const n of nodeToBone.values()) visit(n);
  return out;
}

/** Current pose as a .vrma (one keyframe). Disabled muscles / absent bones are 0°. */
export function exportVrma(model: LoadedModel, values: MuscleValues, root?: PoseRoot): ArrayBuffer {
  const enabled = (name: string) => model.effective.limits.has(name);
  let rotations = new Map<string, Quat>();
  for (const b of model.effective.profile.bones) rotations.set(b.bone, boneRotation(b, values, enabled));
  rotations = foldTwist(model.effective.profile, rotations); // lowerarm_twist: twist goes into the hand
  rotations.set("hips", root?.rotation ?? [0, 0, 0, 1]);
  const skeleton = vrmaSkeleton(model);
  return buildVrma(skeleton, { rotations, hipsTranslation: root?.position ?? skeleton[0]!.translation });
}

/**
 * Pose (muscles + root) from the first frame of a .vrma, for this model:
 * bone rotations are decomposed into muscles (nearest to `prev`), clamped to the model's limits;
 * the hips position is scaled by the ratio of the hips heights (as three-vrm does).
 */
export function poseFromVrma(model: LoadedModel, buf: ArrayBuffer, prev: MuscleValues = {}): { muscles: Record<string, number>; root: PoseRoot; diagnostics: Diagnostic[] } {
  const frame = readVrmaFirstFrame(buf);
  const diagnostics: Diagnostic[] = frame.warnings.map((message) => ({ severity: "warning", message }));
  const ctx: PoseContext = { profile: model.effective.profile, limits: model.effective.limits };
  const muscles: Record<string, number> = {};
  // lowerarm_twist: the .vrma hand rotation carries the twist; read it as twist + hand muscles
  const folded = new Map(twistBones(model.effective.profile).map((t) => [t.child, foldedChildDef(model.effective.profile, t)]));
  for (const b of model.effective.profile.bones) {
    if (isTwistBone(b.bone)) continue;
    const q = frame.rotations.get(b.bone);
    if (!q || !model.getBoneNode(b.bone)) continue;
    const res = decomposeBone(folded.get(b.bone) ?? b, q, prev);
    if (res.residualDeg > 1) {
      diagnostics.push({ severity: "warning", message: `${b.bone}: ${res.residualDeg.toFixed(1)}° of rotation cannot be represented by its muscles and was dropped` });
    }
    for (const [name, deg] of Object.entries(res.values)) {
      if (!model.effective.limits.has(name)) continue; // disabled: always 0°
      const rounded = Math.round(deg * 1000) / 1000;
      if (rounded !== 0) assignMuscle(ctx, muscles, name, rounded, diagnostics);
    }
  }
  const root: PoseRoot = {};
  const hipsRot = frame.rotations.get("hips");
  if (hipsRot) root.rotation = hipsRot;
  if (frame.hipsPosition) {
    const scale = frame.restHipsY > 1e-6 ? model.restHipsPosition.y / frame.restHipsY : 1;
    root.position = [frame.hipsPosition[0] * scale, frame.hipsPosition[1] * scale, frame.hipsPosition[2] * scale];
  }
  return { muscles, root, diagnostics };
}
