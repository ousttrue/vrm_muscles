import { axisMirrorX, length, type Vec3 } from "./math";
import defaultProfileJson from "../profile/synkai.default-0.1.json";
import lowerarmTwistProfileJson from "../profile/synkai.lowerarm_twist-0.1.json";
import thumb3dofProfileJson from "../profile/synkai.thumb3dof-0.1.json";

/** Shape of src/profile/*.json (midline + left side only). */
export interface ProfileJson {
  id: string;
  specVersion: string;
  bones: ReadonlyArray<{
    bone: string;
    side: "center" | "left";
    muscles: ReadonlyArray<{ name: string; axis: readonly number[]; min: number; max: number }>;
  }>;
}

export interface MuscleLimit {
  readonly minDeg: number;
  readonly maxDeg: number;
}

export interface MuscleDef extends MuscleLimit {
  /** Full name, e.g. "leftUpperArm.abduction". */
  readonly name: string;
  readonly bone: string;
  /** Movement name, e.g. "abduction". */
  readonly movement: string;
  /** Unit axis in the T-Pose (model) frame. */
  readonly axis: Vec3;
  /** 0-based gimbal index (0 = outermost). */
  readonly order: number;
}

export interface BoneDef {
  readonly bone: string;
  readonly side: "center" | "left" | "right";
  /** Muscles in gimbal order (outer -> inner). */
  readonly muscles: readonly MuscleDef[];
}

export interface Profile {
  readonly id: string;
  /** Bones in profile order: midline first, then each left bone followed by its right mirror. */
  readonly bones: readonly BoneDef[];
  readonly boneMap: ReadonlyMap<string, BoneDef>;
  readonly muscleMap: ReadonlyMap<string, MuscleDef>;
  /** All muscle names in stable profile order. */
  readonly muscleNames: readonly string[];
}

export function muscleName(bone: string, movement: string): string {
  return `${bone}.${movement}`;
}

/** "leftUpperArm" -> "rightUpperArm". Throws for non-left names. */
export function mirrorBoneName(leftBone: string): string {
  if (!leftBone.startsWith("left")) throw new Error(`not a left bone: ${leftBone}`);
  return "right" + leftBone.slice("left".length);
}

function checkLimit(where: string, min: number, max: number): void {
  if (!(Number.isFinite(min) && Number.isFinite(max) && min <= 0 && 0 <= max)) {
    throw new Error(`${where}: limits must satisfy min <= 0 <= max (got ${min}, ${max})`);
  }
}

export function buildProfile(json: ProfileJson): Profile {
  const bones: BoneDef[] = [];

  const makeBone = (bone: string, side: BoneDef["side"], src: ProfileJson["bones"][number], mirror: boolean): BoneDef => ({
    bone,
    side,
    muscles: src.muscles.map((m, order) => {
      if (m.axis.length !== 3) throw new Error(`${bone}.${m.name}: axis must have 3 components`);
      const raw: Vec3 = [m.axis[0]!, m.axis[1]!, m.axis[2]!];
      if (Math.abs(length(raw) - 1) > 1e-9) throw new Error(`${bone}.${m.name}: axis must be a unit vector`);
      checkLimit(`${bone}.${m.name}`, m.min, m.max);
      return {
        name: muscleName(bone, m.name),
        bone,
        movement: m.name,
        axis: mirror ? axisMirrorX(raw) : raw,
        order,
        minDeg: m.min,
        maxDeg: m.max,
      };
    }),
  });

  for (const src of json.bones) {
    if (src.side === "center") {
      bones.push(makeBone(src.bone, "center", src, false));
    } else {
      bones.push(makeBone(src.bone, "left", src, false));
      bones.push(makeBone(mirrorBoneName(src.bone), "right", src, true));
    }
  }

  const boneMap = new Map<string, BoneDef>();
  const muscleMap = new Map<string, MuscleDef>();
  for (const b of bones) {
    if (boneMap.has(b.bone)) throw new Error(`duplicate bone: ${b.bone}`);
    boneMap.set(b.bone, b);
    for (const m of b.muscles) muscleMap.set(m.name, m);
  }
  return { id: json.id, bones, boneMap, muscleMap, muscleNames: [...muscleMap.keys()] };
}

export const DEFAULT_PROFILE_ID = "synkai.default/0.1";
export const defaultProfile: Profile = buildProfile(defaultProfileJson as ProfileJson);

/**
 * Experimental variant for lowerarm_twist/README.md (not part of the spec): the forearm twist moves
 * from {left,right}LowerArm to the added bone {left,right}LowerArmTwist between LowerArm and Hand.
 */
export const LOWERARM_TWIST_PROFILE_ID = "synkai.lowerarm_twist/0.1";
export const lowerarmTwistProfile: Profile = buildProfile(lowerarmTwistProfileJson as ProfileJson);

/**
 * Experimental variant for tpose_muscle/thumb.md (not part of the spec): {left,right}ThumbMetacarpal
 * gets a 3rd muscle, twist (opposition) about the thumb's long axis, innermost.
 */
export const THUMB3DOF_PROFILE_ID = "synkai.thumb3dof/0.1";
export const thumb3dofProfile: Profile = buildProfile(thumb3dofProfileJson as ProfileJson);

/** Per-model overrides from the SYNKAI_tpose_muscles glTF extension (and missing bones). */
export interface ModelOverrides {
  limits?: Readonly<Record<string, { min: number; max: number }>>;
  disabled?: readonly string[];
  /** Bones present in the model. Muscles of absent bones are treated as disabled. */
  presentBones?: ReadonlySet<string>;
}

export interface EffectiveProfile {
  readonly profile: Profile;
  /** Effective limit per enabled muscle. Disabled muscles are absent. */
  readonly limits: ReadonlyMap<string, MuscleLimit>;
  readonly warnings: readonly string[];
}

export function applyOverrides(profile: Profile, o: ModelOverrides = {}): EffectiveProfile {
  const warnings: string[] = [];
  const disabled = new Set<string>();
  for (const name of o.disabled ?? []) {
    if (!profile.muscleMap.has(name)) warnings.push(`disabled: unknown muscle "${name}"`);
    disabled.add(name);
  }
  const limits = new Map<string, MuscleLimit>();
  for (const m of profile.muscleMap.values()) {
    if (disabled.has(m.name)) continue;
    if (o.presentBones && !o.presentBones.has(m.bone)) continue;
    limits.set(m.name, { minDeg: m.minDeg, maxDeg: m.maxDeg });
  }
  for (const [name, lim] of Object.entries(o.limits ?? {})) {
    if (!profile.muscleMap.has(name)) {
      warnings.push(`limits: unknown muscle "${name}"`);
      continue;
    }
    if (!(lim.min <= 0 && 0 <= lim.max)) {
      warnings.push(`limits: "${name}" must satisfy min <= 0 <= max (got ${lim.min}, ${lim.max}); ignored`);
      continue;
    }
    if (limits.has(name)) limits.set(name, { minDeg: lim.min, maxDeg: lim.max });
  }
  return { profile, limits, warnings };
}
