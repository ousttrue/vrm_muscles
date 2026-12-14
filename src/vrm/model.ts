import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { applyOverrides, type EffectiveProfile, type Profile } from "../muscles/profile";
import { boneRotation, type MuscleValues } from "../muscles/compose";
import { quatTurnY180, vecTurnY180, type Quat, type Vec3 } from "../muscles/math";
import { buildVrma, type VrmaBone } from "./vrma";
import { createPickBoxes } from "./pickBoxes";
import type { PoseRoot } from "../pose/pose";
import type { Diagnostic } from "../pose/pose";
import { readMuscleExtension, type MuscleExtension } from "./extension";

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
  const gltf = await loader.loadAsync(url);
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

  const presentBones = new Set<string>();
  for (const b of profile.bones) {
    if (vrm.humanoid.getNormalizedBoneNode(b.bone as VRMHumanBoneName)) presentBones.add(b.bone);
  }
  const effective = applyOverrides(profile, { ...extension.overrides, presentBones });
  for (const w of effective.warnings) diagnostics.push({ severity: "warning", message: w });

  const hips = vrm.humanoid.getNormalizedBoneNode("hips");
  const restHipsPosition = hips ? hips.position.clone() : new THREE.Vector3();
  const getBoneNode = (bone: string) => vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName);
  // invisible box man fitted to this skeleton, for picking (built at rest, right after loading)
  const pick = createPickBoxes(["hips", ...profile.bones.map((b) => b.bone)], getBoneNode, vrm.scene);
  return {
    label: `VRM ${vrm0 ? "0.x" : "1.0"}`,
    scene: vrm.scene,
    getBoneNode,
    pickBone: (ray) => pick.pickBone(ray),
    setHover: (bone) => pick.setHover(bone),
    setSelected: (bone) => pick.setSelected(bone),
    update: (dt) => vrm.update(dt),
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
 * VRMA skeleton of the model: hips + every profile bone the model has, with rest translations
 * in the spec frame (T-Pose, +Z forward). Normalized bones rest with identity rotation, so a
 * translation relative to an indirect ancestor is the sum of the local positions in between.
 */
export function vrmaSkeleton(model: LoadedModel): VrmaBone[] {
  const toSpec = (v: THREE.Vector3): Vec3 => (model.turnedY180 ? vecTurnY180([v.x, v.y, v.z]) : [v.x, v.y, v.z]);
  const names = ["hips", ...model.effective.profile.bones.map((b) => b.bone)];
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
  const rotations = new Map<string, Quat>();
  for (const b of model.effective.profile.bones) rotations.set(b.bone, boneRotation(b, values, enabled));
  rotations.set("hips", root?.rotation ?? [0, 0, 0, 1]);
  const skeleton = vrmaSkeleton(model);
  return buildVrma(skeleton, { rotations, hipsTranslation: root?.position ?? skeleton[0]!.translation });
}
