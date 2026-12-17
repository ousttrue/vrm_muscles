import { quatMul, type Quat } from "./math";
import type { BoneDef, Profile } from "./profile";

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
