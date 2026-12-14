import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { applyOverrides, type EffectiveProfile, type Profile } from "../muscles/profile";
import { boneRotation, type MuscleValues } from "../muscles/compose";
import { quatTurnY180, vecTurnY180 } from "../muscles/math";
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
  return {
    label: `VRM ${vrm0 ? "0.x" : "1.0"}`,
    scene: vrm.scene,
    getBoneNode: (bone) => vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName),
    update: (dt) => vrm.update(dt),
    dispose: () => VRMUtils.deepDispose(vrm.scene),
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
