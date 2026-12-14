// Minimal vector / quaternion / matrix helpers. No three.js dependency on purpose.

export type Vec3 = readonly [number, number, number];
/** Quaternion as [x, y, z, w]. */
export type Quat = readonly [number, number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = readonly [Vec3, Vec3, Vec3];

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** Q(a, θ) = (a·sin(θ/2), cos(θ/2)). `axis` must be a unit vector. */
export function quatFromAxisAngleRad(axis: Vec3, angleRad: number): Quat {
  const h = angleRad / 2;
  const s = Math.sin(h);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}

/** Hamilton product a * b (b is applied first when rotating vectors). */
export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatNormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const p = quatMul(quatMul(q, [v[0], v[1], v[2], 0]), quatConjugate(q));
  return [p[0], p[1], p[2]];
}

/** Rotation angle of q in radians, in [0, π]. */
export function quatAngleRad(q: Quat): number {
  const v = Math.hypot(q[0], q[1], q[2]);
  return 2 * Math.atan2(v, Math.abs(q[3]));
}

/** Reflect a rotation through the YZ plane (X mirror): (x, y, z, w) -> (x, -y, -z, w). */
export function quatMirrorX(q: Quat): Quat {
  return [q[0], 0 - q[1], 0 - q[2], q[3]];
}

/** Axis (pseudo-vector) reflected through the YZ plane: (x, y, z) -> (x, -y, -z). */
export function axisMirrorX(a: Vec3): Vec3 {
  return [a[0], 0 - a[1], 0 - a[2]]; // 0 - v avoids -0
}

/** True if q1 and q2 represent the same rotation (q and -q are equal). */
export function quatApproxEqual(q1: Quat, q2: Quat, eps = 1e-9): boolean {
  const d = Math.abs(q1[0] * q2[0] + q1[1] * q2[1] + q1[2] * q2[2] + q1[3] * q2[3]);
  return 1 - d < eps;
}

export function mat3FromQuat(q: Quat): Mat3 {
  const [x, y, z, w] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const r = (i: number, j: number) => a[i]![0] * b[0]![j]! + a[i]![1] * b[1]![j]! + a[i]![2] * b[2]![j]!;
  return [
    [r(0, 0), r(0, 1), r(0, 2)],
    [r(1, 0), r(1, 1), r(1, 2)],
    [r(2, 0), r(2, 1), r(2, 2)],
  ];
}

export function mat3Transpose(m: Mat3): Mat3 {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

/** Matrix whose columns are c0, c1, c2. */
export function mat3FromColumns(c0: Vec3, c1: Vec3, c2: Vec3): Mat3 {
  return [
    [c0[0], c1[0], c2[0]],
    [c0[1], c1[1], c2[1]],
    [c0[2], c1[2], c2[2]],
  ];
}

/** Wrap an angle in radians to (-π, π]. */
export function wrapRad(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/**
 * Express a rotation given in a frame turned 180° about Y (e.g. a VRM 0.x model facing -Z):
 * q' = Ry(π)⁻¹ q Ry(π) = (-x, y, -z, w).
 */
export function quatTurnY180(q: Quat): Quat {
  return [0 - q[0], q[1], 0 - q[2], q[3]];
}

/** Position seen from a frame turned 180° about Y: (x, y, z) -> (-x, y, -z). */
export function vecTurnY180(v: Vec3): Vec3 {
  return [0 - v[0], v[1], 0 - v[2]];
}
