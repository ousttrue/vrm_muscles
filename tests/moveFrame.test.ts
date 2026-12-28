import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { alignAxis, boneFrame, poleFrame } from "../src/ik/moveFrame";
import { axisParam } from "../src/gizmo/axisArrow";
import { cross, dot, normalize, quatFromAxisAngleRad, quatRotate, sub, type Vec3 } from "../src/muscles/math";

const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];

describe("axes of the move gizmo", () => {
  it("one axis lies on the line between the joints, the others stay near the bone's own", () => {
    const rotation = quatFromAxisAngleRad(Z, -1);
    const dir = normalize(quatRotate(rotation, [1, 0.1, 0]));
    const q = alignAxis(rotation, dir);
    close(quatRotate(q, X), dir);
    close(quatRotate(q, Z), Z);
    // a leg points down its -Y: the axis keeps its sign
    close(quatRotate(alignAxis([0, 0, 0, 1], [0, -1, 0]), Y), Y);
  });

  it("a hand is moved along the forearm, also with a twist bone between them", () => {
    const rotation = quatFromAxisAngleRad(Y, -0.7);
    const elbow: Vec3 = [0.4, 1.3, 0];
    const dir = quatRotate(rotation, X);
    const at = (k: number): Vec3 => [elbow[0] + dir[0] * k, elbow[1] + dir[1] * k, elbow[2] + dir[2] * k];
    const twisted = quatFromAxisAngleRad(X, 1);
    const q = boneFrame(new Map([["leftLowerArm", { position: elbow, rotation }], ["leftLowerArmTwist", { position: at(0.1), rotation: twisted }], ["leftHand", { position: at(0.25), rotation: twisted }]]), "leftHand");
    close(quatRotate(q, X), dir);
    close(quatRotate(q, Y), Y);
  });

  it("a pole: Z to the pole, Y across the limb, right-handed; no NaN when degenerate", () => {
    const root: Vec3 = [0, 1, 0], mid: Vec3 = [0.05, 0.5, 0.1], end: Vec3 = [0, 0, 0], pole: Vec3 = [0.1, 0.6, 0.5];
    const q = poleFrame(root, mid, end, pole);
    const [x, y, z] = [X, Y, Z].map((a) => quatRotate(q, a)) as [Vec3, Vec3, Vec3];
    close(z, normalize(sub(pole, mid)));
    expect(dot(y, sub(end, root))).toBeCloseTo(0, 6);
    expect(dot(x, sub(end, root))).toBeGreaterThan(0);
    close(cross(x, y), z);
    for (const p of [mid, [0.05, 0.2, 0.1] as Vec3]) expect(poleFrame(root, mid, end, p).every(Number.isFinite)).toBe(true);
  });

  it("the point of the axis nearest to the pointer ray", () => {
    const ray = new THREE.Ray(new THREE.Vector3(0.3, 5, 2), new THREE.Vector3(0, 0, -1));
    expect(axisParam(new THREE.Vector3(0.1, 0, 0), new THREE.Vector3(1, 0, 0), ray)).toBeCloseTo(0.2, 9);
    expect(axisParam(new THREE.Vector3(), new THREE.Vector3(0, 0, 1), ray)).toBeUndefined();
  });
});
