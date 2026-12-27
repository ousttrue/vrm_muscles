// Fingers moved together (posing/README.md §4). Pure, no three.js.
import { degToNormalized, normalizedToDeg } from "../muscles/range";
import type { MuscleLimit } from "../muscles/profile";

export const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"] as const;
export type Finger = (typeof FINGERS)[number];
export type Side = "left" | "right";

const segments = (f: Finger) => (f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"]);

export const curlMuscles = (side: Side, f: Finger): string[] => segments(f).map((s) => `${side}${f}${s}.curl`);
export const spreadMuscle = (side: Side, f: Finger): string => `${side}${f}${segments(f)[0]}.spread`;
export const tipBone = (side: Side, f: Finger): string => `${side}${f}Distal`;

/**
 * Add `delta` to the normalized value (-1..1) of each muscle, within its limits. The joints keep their
 * differences until they reach the end of their range.
 */
export function addNormalized(muscles: Readonly<Record<string, number>>, names: readonly string[], delta: number, limits: ReadonlyMap<string, MuscleLimit>): Record<string, number> {
  const out = { ...muscles };
  for (const name of names) {
    const lim = limits.get(name);
    if (!lim) continue;
    const n = Math.min(1, Math.max(-1, degToNormalized(out[name] ?? 0, lim) + delta));
    const deg = Math.round(normalizedToDeg(n, lim) * 10) / 10;
    if (deg !== 0) out[name] = deg;
    else delete out[name];
  }
  return out;
}
