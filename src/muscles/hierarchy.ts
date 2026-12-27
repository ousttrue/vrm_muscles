// Parent-child relation of the VRM 1.0 humanoid bones that carry muscles (plus hips). No three.js dependency.
import type { Profile } from "./profile";

const TRUNK_PARENT: Readonly<Record<string, string>> = {
  spine: "hips",
  chest: "spine",
  upperChest: "chest",
  neck: "upperChest",
  head: "neck",
};

/** Parent by bone name without the side prefix; a parent starting with a capital is on the same side. */
const SIDE_PARENT: Readonly<Record<string, string>> = {
  Shoulder: "upperChest",
  UpperArm: "Shoulder",
  LowerArm: "UpperArm",
  // LowerArmTwist exists only in the lowerarm_twist experiment; elsewhere it is just a step on the way up
  LowerArmTwist: "LowerArm",
  Hand: "LowerArmTwist",
  UpperLeg: "hips",
  LowerLeg: "UpperLeg",
  Foot: "LowerLeg",
  Toes: "Foot",
};

/** Parent bone (LowerArmTwist included between LowerArm and Hand, whether the profile has it or not). */
export function parentOf(bone: string): string | undefined {
  const m = /^(left|right)(.+)$/.exec(bone);
  if (!m) return TRUNK_PARENT[bone];
  const side = m[1]!;
  const base = m[2]!;
  const finger = /^(Thumb|Index|Middle|Ring|Little)(Metacarpal|Proximal|Intermediate|Distal)$/.exec(base);
  if (finger) {
    const segs = finger[1] === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
    const i = segs.indexOf(finger[2]!);
    if (i < 0) return undefined;
    return i === 0 ? `${side}Hand` : `${side}${finger[1]}${segs[i - 1]}`;
  }
  const p = SIDE_PARENT[base];
  if (p === undefined) return undefined;
  return /^[A-Z]/.test(p) ? side + p : p;
}

/** True if `bone` is `ancestor` or below it. */
export function isInSubtree(bone: string, ancestor: string): boolean {
  for (let b: string | undefined = bone; b !== undefined; b = parentOf(b)) if (b === ancestor) return true;
  return false;
}

const fingers = (side: "left" | "right") => [`${side}ThumbMetacarpal`, ...["Index", "Middle", "Ring", "Little"].map((f) => `${side}${f}Proximal`)];

/** Parts a partial pose can cover: the roots of the subtrees it overwrites, each root included. */
export const POSE_PARTS = {
  legs: ["leftUpperLeg", "rightUpperLeg"],
  // the fingers only: the wrist (Hand) belongs to the arm
  leftHand: fingers("left"),
  rightHand: fingers("right"),
} as const satisfies Record<string, readonly string[]>;
export type PosePart = keyof typeof POSE_PARTS;
export const POSE_PART_NAMES = Object.keys(POSE_PARTS) as PosePart[];

export function isInParts(bone: string, parts: readonly PosePart[]): boolean {
  return parts.some((p) => POSE_PARTS[p].some((root) => isInSubtree(bone, root)));
}

/** Bones of the profile in the part, in profile order. */
export function partBones(profile: Profile, part: PosePart): string[] {
  return profile.bones.map((b) => b.bone).filter((b) => isInParts(b, [part]));
}
