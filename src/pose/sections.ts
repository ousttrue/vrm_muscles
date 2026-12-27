// The sections added in pose notation 0.2 (expressions, lookAt, body) and the scope of a partial pose.
import { isInParts, POSE_PART_NAMES, type PosePart } from "../muscles/hierarchy";
import type { Diagnostic, FullPose, Pose, PoseBody, PoseExpressions } from "./pose";

/** VRM 1.0 preset expressions a pose can set. lookUp etc. are left out: the gaze is `lookAt`. */
export const POSE_EXPRESSIONS = [
  "happy", "angry", "sad", "relaxed", "surprised", "neutral",
  "aa", "ih", "ou", "ee", "oh",
  "blink", "blinkLeft", "blinkRight",
] as const;
const LOOK_PRESETS: readonly string[] = ["lookUp", "lookDown", "lookLeft", "lookRight"];
const isPreset = (name: string) => (POSE_EXPRESSIONS as readonly string[]).includes(name);

export const LOOK_AT_MAX_DEG = { yaw: 180, pitch: 90 } as const;

/** Body shape parameters (boxman/README.md §2) and their smallest values. */
export const BODY_KEYS = ["height", "heads", "shoulderWidth", "hipWidth", "armLength", "legLength"] as const;
export const MIN_HEADS = 1;

type At = { line?: number };
const at = (line: number | undefined): At => (line === undefined ? {} : { line });

function clampWarn(label: string, v: number, min: number, max: number, diag: Diagnostic[], line?: number): number {
  const c = Math.min(max, Math.max(min, v));
  if (c !== v) diag.push({ severity: "warning", ...at(line), message: `${label} = ${v} is out of range [${min}, ${max}]; clamped to ${c}` });
  return c;
}

const badNumber = (v: unknown): v is Exclude<unknown, number> => typeof v !== "number" || !Number.isFinite(v);

export function assignExpression(out: PoseExpressions, kind: "preset" | "custom", name: string, v: unknown, diag: Diagnostic[], line?: number): void {
  const err = (message: string) => void diag.push({ severity: "error", ...at(line), message });
  if (LOOK_PRESETS.includes(name)) return err(`expression "${name}" is not allowed; use lookAt`);
  if (kind === "preset" && !isPreset(name)) return err(`unknown preset expression "${name}"`);
  if (kind === "custom" && isPreset(name)) return err(`"${name}" is a preset expression, not a custom one`);
  if (badNumber(v)) return err(`expression "${name}": weight must be a number`);
  (out[kind] ??= {})[name] = clampWarn(`expression "${name}"`, v as number, 0, 1, diag, line);
}

export function assignLookAt(out: { yaw: number; pitch: number }, key: string, v: unknown, diag: Diagnostic[], line?: number): void {
  if (key !== "yaw" && key !== "pitch") {
    diag.push({ severity: "error", ...at(line), message: `unknown lookAt parameter "${key}"` });
  } else if (badNumber(v)) {
    diag.push({ severity: "error", ...at(line), message: `lookAt ${key} must be a number in degrees` });
  } else {
    const max = LOOK_AT_MAX_DEG[key];
    out[key] = clampWarn(`lookAt ${key}`, v as number, -max, max, diag, line);
  }
}

export function assignBody(out: PoseBody, key: string, v: unknown, diag: Diagnostic[], line?: number): void {
  const k = BODY_KEYS.find((x) => x === key);
  if (!k) {
    diag.push({ severity: "error", ...at(line), message: `unknown body parameter "${key}"` });
  } else if (badNumber(v) || (v as number) <= 0 || (k === "heads" && (v as number) < MIN_HEADS)) {
    diag.push({ severity: "error", ...at(line), message: `body ${k} must be ${k === "heads" ? `a number >= ${MIN_HEADS}` : "a positive number"}` });
  } else {
    out[k] = v as number;
  }
}

/** Validate the part names; unknown ones are reported and left out (never widening the pose to the whole body). */
export function checkParts(names: readonly unknown[], diag: Diagnostic[], line?: number): PosePart[] {
  const out: PosePart[] = [];
  if (names.length === 0) diag.push({ severity: "error", ...at(line), message: `parts needs at least one of ${POSE_PART_NAMES.join(", ")}` });
  for (const n of names) {
    const part = POSE_PART_NAMES.find((p) => p === n);
    if (!part) diag.push({ severity: "error", ...at(line), message: `unknown part "${String(n)}" (${POSE_PART_NAMES.join(", ")})` });
    else if (out.includes(part)) diag.push({ severity: "warning", ...at(line), message: `part "${part}" is listed more than once` });
    else out.push(part);
  }
  return out;
}

const boneOf = (muscle: string) => muscle.slice(0, muscle.lastIndexOf("."));

/** A partial pose has only the muscles of its parts: report and drop the others. */
export function dropOutOfScope(pose: Pose, diag: Diagnostic[], lineOf: (muscle: string) => number | undefined): void {
  const { parts, muscles } = pose;
  if (!parts || !muscles) return;
  for (const name of Object.keys(muscles)) {
    if (isInParts(boneOf(name), parts)) continue;
    delete muscles[name];
    diag.push({ severity: "error", ...at(lineOf(name)), message: `"${name}" is not in the parts of this pose (${parts.join(", ")}); ignored` });
  }
}

/** Warnings for the sections a viewer reads but does not show. */
export function unusedSections(pose: Pose, where: string): Diagnostic[] {
  return (["expressions", "lookAt", "body"] as const)
    .filter((k) => pose[k] !== undefined)
    .map((k) => ({ severity: "warning", message: `${k}: ${where}` }));
}

/**
 * Lay a pose over a full-body one. Sections left out stay as they are. The muscles of a partial pose overwrite
 * the subtrees of its parts: muscles of the parts without a value become 0°, the others stay.
 */
export function mergePose(base: FullPose, next: Pose): FullPose {
  const { parts, muscles, root, ...sections } = next;
  const out: FullPose = { ...base, ...sections };
  if (muscles) {
    const kept = parts ? Object.entries(base.muscles).filter(([n]) => !isInParts(boneOf(n), parts)) : [];
    out.muscles = { ...Object.fromEntries(kept), ...muscles };
  }
  if (root) {
    if (root.position || root.rotation) out.root = root;
    else delete out.root; // rest position, no rotation
  }
  return out;
}
