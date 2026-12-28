// The axes along which an IK target is moved (posing/README.md §2). Pure math, no three.js.
import { cross, dot, length, mat3FromColumns, normalize, quatFromMat3, quatFromTo, quatMul, quatNormalize, quatRotate, scale, sub, type Quat, type Vec3 } from "../muscles/math";
import type { BoneTransform } from "./fullBody";

/** The bone that ends at a target: its line is the "joint direction" (the twist bone lies on the forearm's line). */
function boneBefore(bone: string): string | undefined {
  if (bone === "head") return "neck";
  for (const [end, from] of [["Hand", "LowerArm"], ["LowerArm", "UpperArm"], ["Foot", "LowerLeg"], ["LowerLeg", "UpperLeg"]] as const) {
    if (bone.endsWith(end)) return bone.slice(0, -end.length) + from;
  }
  return undefined;
}

/** `rotation`, turned the least so that one of its axes (the nearest) lies exactly on the line of `dir`. */
export function alignAxis(rotation: Quat, dir: Vec3): Quat {
  if (length(dir) < 1e-6) return rotation;
  const d = normalize(dir);
  let best: Vec3 = [1, 0, 0];
  let bestDot = 0;
  for (const a of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
    const w = quatRotate(rotation, a);
    const c = dot(w, d);
    if (Math.abs(c) > Math.abs(bestDot)) [best, bestDot] = [w, c];
  }
  return quatNormalize(quatMul(quatFromTo(best, bestDot < 0 ? scale(d, -1) : d), rotation));
}

/** Local axes of the bone that ends at `bone`, one of them on the line between the two joints. */
export function boneFrame(bones: ReadonlyMap<string, BoneTransform>, bone: string): Quat {
  const at = bones.get(bone)!;
  const before = bones.get(boneBefore(bone) ?? "");
  return before ? alignAxis(before.rotation, sub(at.position, before.position)) : at.rotation;
}

/**
 * Axes of a pole target. Z: from the elbow / knee to the pole. X: along the limb (shoulder to hand).
 * Y: across both, the direction that swings the elbow / knee around.
 */
export function poleFrame(root: Vec3, mid: Vec3, end: Vec3, pole: Vec3): Quat {
  const toPole = sub(pole, mid);
  const z: Vec3 = length(toPole) < 1e-6 ? [0, 0, 1] : normalize(toPole);
  let y = cross(z, sub(end, root));
  if (length(y) < 1e-6) y = cross(z, Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  y = normalize(y);
  return quatNormalize(quatFromMat3(mat3FromColumns(cross(y, z), y, z)));
}
