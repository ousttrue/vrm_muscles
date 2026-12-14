import type { MuscleLimit } from "./profile";

/** Normalized value n in [-1, 1] -> degrees. n >= 0: n * max, n < 0: n * (-min). */
export function normalizedToDeg(n: number, limit: MuscleLimit): number {
  const c = Math.min(1, Math.max(-1, n));
  return c >= 0 ? c * limit.maxDeg : c * -limit.minDeg;
}

/** Degrees -> normalized value in [-1, 1]. A side with limit 0 maps to 0. */
export function degToNormalized(deg: number, limit: MuscleLimit): number {
  const d = clampDeg(deg, limit);
  if (d > 0) return limit.maxDeg === 0 ? 0 : d / limit.maxDeg;
  if (d < 0) return limit.minDeg === 0 ? 0 : d / -limit.minDeg;
  return 0;
}

export function clampDeg(deg: number, limit: MuscleLimit): number {
  return Math.min(limit.maxDeg, Math.max(limit.minDeg, deg));
}

export function isInRange(deg: number, limit: MuscleLimit): boolean {
  return deg >= limit.minDeg && deg <= limit.maxDeg;
}
