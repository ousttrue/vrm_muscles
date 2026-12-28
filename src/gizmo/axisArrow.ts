import * as THREE from "three";

/** Arrows along three axes: shared by the root gizmo (world axes) and the move gizmo of the handles (local axes). */
export const AXIS_COLORS = [0xff5555, 0x55dd55, 0x5588ff] as const;

/** An arrow of length 1 along the axis (0: X, 1: Y, 2: Z) of its parent. */
export function makeArrow(axis: number): THREE.Group {
  const color = AXIS_COLORS[axis]!;
  const arrow = new THREE.Group();
  const shaft = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.85, 0, 0)]),
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
  );
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.15, 12), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  cone.position.set(0.925, 0, 0);
  cone.rotation.z = -Math.PI / 2;
  arrow.add(shaft, cone);
  arrow.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3().setComponent(axis, 1));
  return arrow;
}

/** Where on the line (from `center`, along the unit `axis`) the ray passes closest; undefined: seen end-on. */
export function axisParam(center: THREE.Vector3, axis: THREE.Vector3, ray: THREE.Ray): number | undefined {
  const w0 = center.clone().sub(ray.origin);
  const b = axis.dot(ray.direction);
  const denom = 1 - b * b;
  if (denom < 1e-6) return undefined;
  return (b * ray.direction.dot(w0) - axis.dot(w0)) / denom;
}

/** Distance (px) from `p` to the segment. */
export function distToSegment(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const ab = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}
