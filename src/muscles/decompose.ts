import {
  cross,
  dot,
  mat3FromColumns,
  mat3FromQuat,
  mat3Mul,
  mat3Transpose,
  quatAngleRad,
  quatConjugate,
  quatMul,
  RAD2DEG,
  wrapRad,
  type Quat,
  type Vec3,
} from "./math";
import { boneRotation, type MuscleValues } from "./compose";
import type { BoneDef } from "./profile";

export interface DecomposeResult {
  /** Muscle name -> degrees (not clamped). */
  values: Record<string, number>;
  /**
   * Angle (degrees) of the rotation that the muscles could not represent:
   * angle(q_reconstructed⁻¹ * q). 0 for an exact round trip.
   */
  residualDeg: number;
}

const SINGULAR_EPS = 1e-9;

/**
 * 2-DoF: the (θ1, θ2) whose rotation Q(e1, θ1) Q(e2, θ2) is closest to q (smallest dropped angle).
 * With u = (cos θ1/2, sin θ1/2) and v = (cos θ2/2, sin θ2/2), the quaternion dot product is
 * <Q(e1,θ1) Q(e2,θ2), q> = uᵀ M v, M = [[q_w, e2·q_v], [e1·q_v, (e1×e2)·q_v]]; the dropped angle
 * 2·acos|uᵀ M v| is smallest at M's top singular vectors. A tie (e.g. nothing representable)
 * keeps θ1 from `prev`.
 */
function closest2(e1: Vec3, e2: Vec3, q: Quat, prev1Rad: number, prev2Rad: number): [number, number] {
  const qv: Vec3 = [q[0], q[1], q[2]];
  const m00 = q[3], m01 = dot(e2, qv), m10 = dot(e1, qv), m11 = dot(cross(e1, e2), qv);
  // top eigenvector of MᵀM = [[p, c], [c, s]]
  const p = m00 * m00 + m10 * m10, s = m01 * m01 + m11 * m11, c = m00 * m01 + m10 * m11;
  let v: [number, number];
  if (Math.hypot(p - s, 2 * c) > SINGULAR_EPS) {
    const phi = 0.5 * Math.atan2(2 * c, p - s);
    v = [Math.cos(phi), Math.sin(phi)];
  } else {
    // equal singular values: any u works; take θ1 from prev and the best θ2 for it
    const u: [number, number] = [Math.cos(prev1Rad / 2), Math.sin(prev1Rad / 2)];
    const w: [number, number] = [u[0] * m00 + u[1] * m10, u[0] * m01 + u[1] * m11];
    if (Math.hypot(w[0], w[1]) < SINGULAR_EPS) return [prev1Rad, prev2Rad];
    return [prev1Rad, wrapRad(2 * Math.atan2(w[1], w[0]))];
  }
  const u: [number, number] = [m00 * v[0] + m01 * v[1], m10 * v[0] + m11 * v[1]];
  return [wrapRad(2 * Math.atan2(u[1], u[0])), wrapRad(2 * Math.atan2(v[1], v[0]))];
}

/**
 * Quaternion -> muscles for one bone.
 * 3 muscles: gimbal-order Euler decomposition (exact).
 * 1 or 2 muscles: the values whose rotation is closest to q; the dropped angle is reported in residualDeg.
 * Where several solutions exist, the one closest to `prev` (previous frame's values) is chosen.
 */
export function decomposeBone(bone: BoneDef, q: Quat, prev: MuscleValues = {}): DecomposeResult {
  const ms = bone.muscles;
  const values: Record<string, number> = {};
  if (ms.length === 0) return { values, residualDeg: quatAngleRad(q) * RAD2DEG };

  if (ms.length === 1) {
    // Swing-twist: keep the twist about the single axis (the closest rotation about it).
    const m = ms[0]!;
    const a = m.axis;
    const t = 2 * Math.atan2(q[0] * a[0] + q[1] * a[1] + q[2] * a[2], q[3]);
    values[m.name] = wrapRad(t) * RAD2DEG;
  } else if (ms.length === 2) {
    const [m1, m2] = [ms[0]!, ms[1]!];
    if (Math.abs(dot(m1.axis, m2.axis)) > 1e-9) throw new Error(`${bone.bone}: gimbal axes 1 and 2 must be orthogonal`);
    const [a, b] = closest2(m1.axis, m2.axis, q, (prev[m1.name] ?? 0) / RAD2DEG, (prev[m2.name] ?? 0) / RAD2DEG);
    values[m1.name] = a * RAD2DEG;
    values[m2.name] = b * RAD2DEG;
  } else {
    const e1 = ms[0]!.axis;
    const e2 = ms[1]!.axis;
    if (Math.abs(dot(e1, e2)) > 1e-9) throw new Error(`${bone.bone}: gimbal axes 1 and 2 must be orthogonal`);
    const e3 = cross(e1, e2);
    const d = dot(ms[2]!.axis, e3);
    if (Math.abs(Math.abs(d) - 1) > 1e-9) throw new Error(`${bone.bone}: gimbal axis 3 must be orthogonal to 1 and 2`);
    const s3 = Math.sign(d);
    // Express R in the basis (e1, e2, e3): R' = Bᵀ R B = Rx(θ1) Ry(θ2) Rz(s3·θ3).
    const B = mat3FromColumns(e1, e2, e3);
    const r = mat3Mul(mat3Mul(mat3Transpose(B), mat3FromQuat(q)), B);
    const prevRad = ms.map((m) => (prev[m.name] ?? 0) / RAD2DEG);
    const p1 = prevRad[0]!;
    const p2 = prevRad[1]!;
    const p3 = prevRad[2]! * s3;

    const sb = Math.min(1, Math.max(-1, r[0][2]));
    const cb = Math.hypot(r[0][0], r[0][1]);
    let a: number, b: number, c: number;
    if (cb < SINGULAR_EPS) {
      // Gimbal lock (θ2 = ±90°): only θ1 ± θ3 is determined. Keep θ1 from the previous frame.
      b = sb > 0 ? Math.PI / 2 : -Math.PI / 2;
      const combo = Math.atan2(r[1][0], r[1][1]); // b=+90: a+c, b=-90: c-a
      a = p1;
      c = wrapRad(sb > 0 ? combo - a : combo + a);
    } else {
      const a0 = Math.atan2(-r[1][2], r[2][2]);
      const b0 = Math.asin(sb);
      const c0 = Math.atan2(-r[0][1], r[0][0]);
      // The other Tait-Bryan solution of the same rotation.
      const a1 = wrapRad(a0 + Math.PI);
      const b1 = wrapRad(Math.PI - b0);
      const c1 = wrapRad(c0 + Math.PI);
      // Choose between the two solutions:
      //   1. smaller range violation (degrees outside [min, max]),
      //   2. closer to prev (spec: avoid jumps near singularities),
      //   3. principal solution (|θ2| <= 90°).
      const signs = [1, 1, s3];
      const violation = (sol: readonly number[]) =>
        sol.reduce((acc, rad, i) => {
          const m = ms[i]!;
          const deg = signs[i]! * rad * RAD2DEG;
          return acc + Math.max(0, m.minDeg - deg, deg - m.maxDeg);
        }, 0);
      const dist = (sol: readonly number[]) =>
        Math.abs(wrapRad(sol[0]! - p1)) + Math.abs(wrapRad(sol[1]! - p2)) + Math.abs(wrapRad(sol[2]! - p3));
      const s0 = [a0, b0, c0];
      const s1 = [a1, b1, c1];
      const v0 = violation(s0), v1 = violation(s1);
      let pick = s0;
      if (v1 + 1e-9 < v0) pick = s1;
      else if (Math.abs(v1 - v0) <= 1e-9 && dist(s1) + 1e-9 < dist(s0)) pick = s1;
      [a, b, c] = [pick[0]!, pick[1]!, pick[2]!];
    }
    values[ms[0]!.name] = a * RAD2DEG;
    values[ms[1]!.name] = b * RAD2DEG;
    values[ms[2]!.name] = s3 * c * RAD2DEG;
  }

  const rec = boneRotation(bone, values);
  const residualDeg = quatAngleRad(quatMul(quatConjugate(rec), q)) * RAD2DEG;
  return { values, residualDeg };
}
