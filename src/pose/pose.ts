import { defaultProfile, type MuscleLimit, type Profile } from "../muscles/profile";
import { clampDeg } from "../muscles/range";
import type { PosePart } from "../muscles/hierarchy";
import type { Quat, Vec3 } from "../muscles/math";

export const POSE_FORMAT = "synkai.humanoidPose";
export const POSE_VERSION = "0.2";
/** JSON Schema of the JSON notation (synkai.default/0.1), generated into public/schema/ by `npm run schema`. */
export const POSE_SCHEMA_URL = "https://ousttrue.github.io/vrm_muscles/schema/pose-0.2.schema.json";

export interface PoseRoot {
  /** hips world position (m). Omitted: the model's rest hips position. */
  position?: Vec3;
  /** hips world rotation (xyzw). Omitted: identity. */
  rotation?: Quat;
}

/** Expression weights (0-1). Expressions not written are 0. */
export interface PoseExpressions {
  preset?: Record<string, number>;
  custom?: Record<string, number>;
}

/** T-Pose body shape: the box man's parameters (boxman/README.md §2). */
export interface PoseBody {
  height?: number;
  heads?: number;
  shoulderWidth?: number;
  hipWidth?: number;
  armLength?: number;
  legLength?: number;
}

/**
 * A pose document. A section left out means "leave it as it is" (notation 0.2). The parsers turn 0.1 documents,
 * where a missing root / muscles is the default, into `root: {}` / `muscles: {}`.
 */
export interface Pose {
  profile: string;
  /** A partial pose: the muscles cover only these parts. Omitted: the whole body. */
  parts?: PosePart[];
  root?: PoseRoot;
  /** Muscle name -> degrees. Missing muscles (of the parts) are 0°. */
  muscles?: Record<string, number>;
  expressions?: PoseExpressions;
  /** Gaze relative to the head, degrees. yaw > 0: the model's left, pitch > 0: up. */
  lookAt?: { yaw: number; pitch: number };
  body?: PoseBody;
}

/** The pose of a whole model: muscles are always there, and cover the whole body. */
export interface FullPose extends Omit<Pose, "parts"> {
  muscles: Record<string, number>;
}

export interface Diagnostic {
  severity: "error" | "warning";
  /** 1-based line number in the source text, when known. */
  line?: number;
  message: string;
}

export interface ParseResult {
  pose: Pose;
  diagnostics: Diagnostic[];
}

export interface PoseContext {
  profile: Profile;
  /**
   * Effective limits of enabled muscles (see applyOverrides). Muscles absent here are disabled.
   * Default: the profile's own limits, all enabled.
   */
  limits: ReadonlyMap<string, MuscleLimit>;
}

export function defaultContext(profile: Profile = defaultProfile): PoseContext {
  const limits = new Map<string, MuscleLimit>();
  for (const m of profile.muscleMap.values()) limits.set(m.name, { minDeg: m.minDeg, maxDeg: m.maxDeg });
  return { profile, limits };
}

/**
 * Validate one muscle assignment and store it (clamped) into `out`.
 * Shared by the JSON and text parsers.
 */
export function assignMuscle(
  ctx: PoseContext,
  out: Record<string, number>,
  name: string,
  deg: number,
  diag: Diagnostic[],
  line?: number,
): void {
  const at = line === undefined ? {} : { line };
  if (!ctx.profile.muscleMap.has(name)) {
    diag.push({ severity: "error", ...at, message: `unknown muscle "${name}"` });
    return;
  }
  if (!Number.isFinite(deg)) {
    diag.push({ severity: "error", ...at, message: `"${name}": value must be a finite number` });
    return;
  }
  const lim = ctx.limits.get(name);
  if (!lim) {
    diag.push({ severity: "warning", ...at, message: `"${name}" is disabled for this model; treated as 0°` });
    return;
  }
  if (name in out) diag.push({ severity: "warning", ...at, message: `"${name}" is set more than once; the last value wins` });
  const c = clampDeg(deg, lim);
  if (c !== deg) {
    diag.push({
      severity: "warning",
      ...at,
      message: `"${name}" = ${deg} is out of range [${lim.minDeg}, ${lim.maxDeg}]; clamped to ${c}`,
    });
  }
  out[name] = c;
}

/** Validate a root rotation; normalizes non-unit quaternions with a warning. */
export function checkRotation(q: Quat, diag: Diagnostic[], line?: number): Quat | undefined {
  const at = line === undefined ? {} : { line };
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(n > 1e-12) || !q.every(Number.isFinite)) {
    diag.push({ severity: "error", ...at, message: "root rotation must be a non-zero quaternion" });
    return undefined;
  }
  if (Math.abs(n - 1) > 1e-6) {
    diag.push({ severity: "warning", ...at, message: "root rotation is not unit length; normalized" });
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
  }
  return q;
}

/** Muscles in profile order (bone order, then gimbal order), zero values removed. */
export function orderedNonZeroMuscles(profile: Profile, muscles: Readonly<Record<string, number>>): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const name of profile.muscleNames) {
    const v = muscles[name];
    if (v !== undefined && v !== 0) out.push([name, v]);
  }
  return out;
}
