import { DEG2RAD, QUAT_IDENTITY, quatFromAxisAngleRad, quatMul, quatRotate, type Quat, type Vec3 } from "./math";
import type { BoneDef, Profile } from "./profile";

/** Muscle name -> angle in degrees. Missing muscles are 0°. */
export type MuscleValues = Readonly<Record<string, number>>;

/** Optional filter: muscles for which this returns false are treated as 0° (disabled / missing bone). */
export type MuscleFilter = (muscleName: string) => boolean;

function valueDeg(values: MuscleValues, name: string, filter?: MuscleFilter): number {
  if (filter && !filter(name)) return 0;
  const v = values[name];
  return v === undefined || !Number.isFinite(v) ? 0 : v;
}

/**
 * Normalized local rotation of one bone:
 * q_b = Q(a1, θ1) * Q(a2, θ2) * Q(a3, θ3)  (outer -> inner, intrinsic).
 */
export function boneRotation(bone: BoneDef, values: MuscleValues, filter?: MuscleFilter): Quat {
  let q: Quat = QUAT_IDENTITY;
  for (const m of bone.muscles) {
    const deg = valueDeg(values, m.name, filter);
    if (deg !== 0) q = quatMul(q, quatFromAxisAngleRad(m.axis, deg * DEG2RAD));
  }
  return q;
}

/** Local rotation for every bone in the profile (bones without muscles are not listed: identity). */
export function poseRotations(profile: Profile, values: MuscleValues, filter?: MuscleFilter): Map<string, Quat> {
  const out = new Map<string, Quat>();
  for (const b of profile.bones) out.set(b.bone, boneRotation(b, values, filter));
  return out;
}

/**
 * Axis of ring i in the parent bone's frame:
 * Q(a1, θ1) … Q(a_{i-1}, θ_{i-1}) applied to a_i.
 * Multiply by the parent's world rotation to get the world axis.
 */
export function ringAxisInParent(bone: BoneDef, values: MuscleValues, index: number, filter?: MuscleFilter): Vec3 {
  const target = bone.muscles[index];
  if (!target) throw new Error(`${bone.bone}: no muscle at gimbal index ${index}`);
  let q: Quat = QUAT_IDENTITY;
  for (let i = 0; i < index; i++) {
    const m = bone.muscles[i]!;
    q = quatMul(q, quatFromAxisAngleRad(m.axis, valueDeg(values, m.name, filter) * DEG2RAD));
  }
  return quatRotate(q, target.axis);
}
