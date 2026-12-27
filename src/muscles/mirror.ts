// The mirror image of muscle values (the spec's left/right rule: same value on the other side).
import type { Profile } from "./profile";

/** Midline muscles whose positive direction is "to the model's left": negated in the mirror. */
const MIDLINE_SIDEWAYS = /^(spine|chest|upperChest|neck|head)\.(lateral|rotation)$/;

/** The mirror name of a muscle (left <-> right; midline muscles keep their name). */
export function mirrorMuscleName(name: string): string {
  if (name.startsWith("left")) return "right" + name.slice(4);
  if (name.startsWith("right")) return "left" + name.slice(5);
  return name;
}

/** Swap the sides and negate the midline lateral / rotation. Muscles the profile lacks are dropped. */
export function mirrorMuscles(muscles: Readonly<Record<string, number>>, profile: Profile): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, v] of Object.entries(muscles)) {
    const m = mirrorMuscleName(name);
    if (profile.muscleMap.has(m)) out[m] = MIDLINE_SIDEWAYS.test(m) ? 0 - v : v;
  }
  return out;
}

/** Give the other side the values of `from`; the midline stays. */
export function copySide(muscles: Readonly<Record<string, number>>, from: "left" | "right"): Record<string, number> {
  const kept = Object.entries(muscles).filter(([n]) => n.startsWith(from) || mirrorMuscleName(n) === n);
  return Object.fromEntries([...kept, ...kept.filter(([n]) => n.startsWith(from)).map(([n, v]) => [mirrorMuscleName(n), v] as const)]);
}
