import { quatConjugate, quatMul, type Quat, type Vec3 } from "./math";
import type { BoneDef, MuscleDef, Profile } from "./profile";

/**
 * lowerarm_twist experiment (lowerarm_twist/README.md, not part of the spec).
 *
 * The profile synkai.lowerarm_twist/0.1 adds {left,right}LowerArmTwist between LowerArm and Hand,
 * carrying the forearm twist. VRM humanoid has no such bone, so anything VRM-facing (raw bones,
 * .vrma) folds the twist into the hand: q_hand' = q_twist * q_hand. That gives the hand the same
 * world rotation as with the extra bone; only the skin differs (the twist ends at the wrist).
 */

export interface TwistBone {
  /** e.g. "leftLowerArmTwist" */
  readonly twist: string;
  /** e.g. "leftLowerArm" */
  readonly parent: string;
  /** e.g. "leftHand" */
  readonly child: string;
}

/** Twist bones of the profile (none for synkai.default/0.1). */
export function twistBones(profile: Profile): TwistBone[] {
  const out: TwistBone[] = [];
  for (const side of ["left", "right"]) {
    const twist = `${side}LowerArmTwist`;
    if (profile.boneMap.has(twist)) out.push({ twist, parent: `${side}LowerArm`, child: `${side}Hand` });
  }
  return out;
}

/** Bones that are not VRM humanoid bones (must not be written to a .vrma or a VRM humanoid). */
export function isTwistBone(bone: string): boolean {
  return /^(left|right)LowerArmTwist$/.test(bone);
}

/**
 * VRM-facing local rotations: each twist bone's rotation is multiplied into its child (hand)
 * and the twist bone is removed. Other entries are copied.
 */
export function foldTwist(profile: Profile, rotations: ReadonlyMap<string, Quat>): Map<string, Quat> {
  const out = new Map(rotations);
  for (const t of twistBones(profile)) {
    const qt = out.get(t.twist);
    out.delete(t.twist);
    if (!qt) continue;
    out.set(t.child, quatMul(qt, out.get(t.child) ?? [0, 0, 0, 1]));
  }
  return out;
}

/**
 * For reading a VRM-facing hand rotation back: the twist muscle (outermost) followed by the hand's
 * muscles, as one bone. With twist / flexion / deviation this is a 3-DoF gimbal, so the folded
 * rotation decomposes exactly.
 */
export function foldedChildDef(profile: Profile, t: TwistBone): BoneDef {
  const twist = profile.boneMap.get(t.twist)!;
  const child = profile.boneMap.get(t.child)!;
  return {
    bone: t.child,
    side: child.side,
    muscles: [...twist.muscles, ...child.muscles].map((m, order) => ({ ...m, order })),
  };
}

/**
 * Control profile for the VRMC_node_constraint mode: the model is driven as a VRM would be, with no
 * twist bone. The twist bones are removed and each hand gets the folded muscles (twist, flexion,
 * deviation), so the twist is edited as the hand's roll. Muscle names and the profile id are kept,
 * so poses (text / JSON) are the same in both modes.
 */
export function constraintControlProfile(profile: Profile): Profile {
  const pairs = twistBones(profile);
  const folded = new Map(pairs.map((t) => [t.child, foldedChildDef(profile, t)]));
  const twist = new Set(pairs.map((t) => t.twist));
  const bones = profile.bones.filter((b) => !twist.has(b.bone)).map((b) => folded.get(b.bone) ?? b);
  const boneMap = new Map(bones.map((b) => [b.bone, b]));
  const muscleMap = new Map<string, MuscleDef>();
  for (const b of bones) for (const m of b.muscles) muscleMap.set(m.name, m);
  return { id: profile.id, bones, boneMap, muscleMap, muscleNames: [...muscleMap.keys()] };
}

/**
 * What a roll constraint (VRMC_node_constraint-1.0, weight 1) takes from a rotation: its twist about
 * `axis` in the swing-twist decomposition q = swing * twist. Returns [twist, swing-part left for the
 * child] with twist * rest = q.
 */
export function splitRoll(q: Quat, axis: Vec3): [Quat, Quat] {
  const d = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2];
  const n = Math.hypot(d, q[3]);
  // 180° swing: the twist is undefined; keep none
  const twist: Quat = n < 1e-12 ? [0, 0, 0, 1] : [(axis[0] * d) / n, (axis[1] * d) / n, (axis[2] * d) / n, q[3] / n];
  return [twist, quatMul(quatConjugate(twist), q)];
}
