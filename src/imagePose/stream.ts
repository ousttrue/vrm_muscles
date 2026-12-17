import { quatConjugate, quatMirrorX, quatMul, quatNormalize, quatPow, type Quat, type Vec3 } from "../muscles/math";
import type { Profile } from "../muscles/profile";
import type { ExpressionPreset } from "../vrm/boxmanFace";
import type { FitResult } from "./fit";

/**
 * Webcam (boxman/README.md §7.4): mirror and smooth the per-frame fits. Pure math, no three.js.
 */

/** Midline muscles whose positive direction is "to the model's left": negated in the mirror. */
const MIDLINE_SIDEWAYS = /^(spine|chest|upperChest|neck|head)\.(lateral|rotation)$/;
const SWAP: Partial<Record<ExpressionPreset, ExpressionPreset>> = {
  blinkLeft: "blinkRight",
  blinkRight: "blinkLeft",
  lookLeft: "lookRight",
  lookRight: "lookLeft",
};

/** The mirror name of a muscle (left <-> right; midline muscles keep their name). */
export function mirrorMuscleName(name: string): string {
  if (name.startsWith("left")) return "right" + name.slice(4);
  if (name.startsWith("right")) return "left" + name.slice(5);
  return name;
}

/**
 * The mirror pose (as in a mirror: the person's right hand moves the model's left hand). Same values on the
 * other side (the spec's left/right rule), midline lateral / rotation negated, the root reflected through the
 * YZ plane, blinks swapped and the lookAt's yaw negated. Muscles the profile lacks are dropped.
 */
export function mirrorFit(r: FitResult, profile: Profile): FitResult {
  const muscles: Record<string, number> = {};
  for (const [name, v] of Object.entries(r.muscles)) {
    const m = mirrorMuscleName(name);
    if (profile.muscleMap.has(m)) muscles[m] = MIDLINE_SIDEWAYS.test(m) ? 0 - v : v;
  }
  const expressions: Partial<Record<ExpressionPreset, number>> = {};
  for (const [k, v] of Object.entries(r.expressions) as Array<[ExpressionPreset, number]>) expressions[SWAP[k] ?? k] = v;
  const p = r.root.position;
  return {
    ...r,
    muscles,
    root: { position: [0 - p[0], p[1], p[2]], rotation: quatMirrorX(r.root.rotation) },
    expressions,
    ...(r.look ? { look: { yaw: 0 - r.look.yaw, pitch: r.look.pitch } } : {}),
    hands: { ...(r.hands.right !== undefined ? { left: r.hands.right } : {}), ...(r.hands.left !== undefined ? { right: r.hands.left } : {}) },
    // the warnings name sides and muscles: as applied to the model
    warnings: r.warnings.map((w) => w.replace(/left|right/g, (m) => (m === "left" ? "right" : "left"))),
  };
}

/** prev · (prev⁻¹ next)^t: from prev toward next by t (0..1), the shorter way. */
export function quatSlerp(prev: Quat, next: Quat, t: number): Quat {
  return quatNormalize(quatMul(prev, quatPow(quatMul(quatConjugate(prev), next), t)));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Exponential smoothing: keep `smoothing` (0 = none, toward 1 = slower) of the previous frame. Muscles and
 * expressions missing in a frame count as 0. Muscles are rounded to 0.1°, expressions to 0.01.
 */
export function smoothFit(prev: FitResult | undefined, next: FitResult, smoothing: number): FitResult {
  if (!prev || smoothing <= 0) return next;
  const t = 1 - Math.min(Math.max(smoothing, 0), 0.99);
  const muscles: Record<string, number> = {};
  for (const name of new Set([...Object.keys(prev.muscles), ...Object.keys(next.muscles)])) {
    const v = Math.round(lerp(prev.muscles[name] ?? 0, next.muscles[name] ?? 0, t) * 10) / 10;
    if (v !== 0) muscles[name] = v;
  }
  const expressions: Partial<Record<ExpressionPreset, number>> = {};
  for (const k of new Set([...Object.keys(prev.expressions), ...Object.keys(next.expressions)]) as Set<ExpressionPreset>) {
    const v = Math.round(lerp(prev.expressions[k] ?? 0, next.expressions[k] ?? 0, t) * 100) / 100;
    if (v > 0) expressions[k] = v;
  }
  const pp = prev.root.position, np = next.root.position;
  const position: Vec3 = [lerp(pp[0], np[0], t), lerp(pp[1], np[1], t), lerp(pp[2], np[2], t)];
  const look = next.look && prev.look ? { yaw: lerp(prev.look.yaw, next.look.yaw, t), pitch: lerp(prev.look.pitch, next.look.pitch, t) } : next.look;
  return {
    ...next,
    muscles,
    root: { position, rotation: quatSlerp(prev.root.rotation, next.root.rotation, t) },
    expressions,
    ...(look ? { look } : {}),
  };
}
