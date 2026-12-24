import * as THREE from "three";
import type { Profile } from "../muscles/profile";
import type { VRMHumanBoneName } from "@pixiv/three-vrm";
import { BASE_HEAD_Y, type BoxmanSkeleton } from "./boxman";
import type { LookAtInputMax } from "./boxmanFace";
import { applyPose, type LoadedModel } from "./model";
import { measureTips } from "./tips";

type V3 = readonly [number, number, number];

/** Range maps of a three-vrm lookAt applier (bone or expression type). */
interface RangeMaps {
  rangeMapHorizontalInner?: { inputMaxValue: number };
  rangeMapHorizontalOuter?: { inputMaxValue: number };
  rangeMapVerticalDown?: { inputMaxValue: number };
  rangeMapVerticalUp?: { inputMaxValue: number };
}

/**
 * The skeleton of a loaded VRM, to build a box man from (boxman/README.md §4).
 * Call right after loading: the normalized bones are reset to the T-Pose (identity rotations, hips at
 * rest) and positions are read in world space. The scene of a VRM 0.x model is already turned to face +Z
 * (loadVrm), so world positions are in the spec frame either way.
 */
export function boxmanSkeletonFromVrm(model: LoadedModel, profile: Profile): BoxmanSkeleton {
  const vrm = model.vrm;
  if (!vrm) throw new Error("not a VRM");
  applyPose(model, {});
  model.scene.updateMatrixWorld(true);
  const pos = (bone: string): V3 | undefined => {
    const node = model.getBoneNode(bone);
    if (!node) return undefined;
    const p = node.getWorldPosition(new THREE.Vector3());
    return [p.x, p.y, p.z];
  };

  const heads = new Map<string, V3>();
  for (const bone of ["hips", ...profile.bones.map((b) => b.bone)]) {
    const p = pos(bone);
    if (p) heads.set(bone, p);
  }
  const head = heads.get("head");
  if (!head || !heads.has("hips")) throw new Error("the VRM has no head or hips bone");

  // the ends of the head, fingers and toes, on the meshes (bind pose = rest right after loading)
  const tips = measureTips(vrm.scene, (b) => vrm.humanoid.getRawBoneNode(b as VRMHumanBoneName), head[1] / BASE_HEAD_Y);
  let top = tips.get("head")?.[1];
  if (top === undefined) {
    // no vertices of the head's own: the top of all the meshes
    const box = new THREE.Box3();
    vrm.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) box.expandByObject(o);
    });
    top = box.isEmpty() ? 0 : box.max.y;
  }

  // eyes: left eye relative to the head bone, averaged with the mirrored right eye
  const eyes = (["leftEye", "rightEye"] as const).map(pos).filter((p): p is V3 => !!p);
  const eye =
    eyes.length > 0
      ? {
          x: eyes.reduce((a, p) => a + Math.abs(p[0] - head[0]), 0) / eyes.length,
          y: eyes.reduce((a, p) => a + (p[1] - head[1]), 0) / eyes.length,
        }
      : undefined;

  const sk: BoxmanSkeleton = { heads, top, tips };
  if (eye) sk.eye = eye;
  const lookAt = vrm.lookAt;
  if (lookAt) {
    const o = lookAt.offsetFromHeadBone;
    // VRM 0.x: the offset is in the model's frame, turned 180° about Y from the spec frame
    sk.lookAtOffset = model.turnedY180 ? [-o.x, o.y, -o.z] : [o.x, o.y, o.z];
    const maps = lookAt.applier as unknown as RangeMaps;
    const input = (m: { inputMaxValue: number } | undefined) => m?.inputMaxValue ?? 90;
    const inputMax: LookAtInputMax = {
      horizontalInner: input(maps.rangeMapHorizontalInner),
      horizontalOuter: input(maps.rangeMapHorizontalOuter),
      verticalDown: input(maps.rangeMapVerticalDown),
      verticalUp: input(maps.rangeMapVerticalUp),
    };
    sk.lookAtInputMax = inputMax;
  }
  if (model.extension.present) sk.overrides = model.extension.overrides;
  return sk;
}
