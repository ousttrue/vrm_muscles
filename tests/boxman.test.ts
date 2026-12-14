// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P } from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { applyPose } from "../src/vrm/model";

describe("box man", () => {
  const m = createBoxman(P);

  it("has every profile bone and hips, all muscles enabled", () => {
    for (const b of P.bones) expect(m.getBoneNode(b.bone), b.bone).not.toBeNull();
    expect(m.getBoneNode("hips")).not.toBeNull();
    expect(m.effective.limits.size).toBe(89);
  });

  it("rests in T-Pose with identity rotations, facing +Z, left on +X", () => {
    for (const b of P.bones) expect(m.getBoneNode(b.bone)!.quaternion.equals(new THREE.Quaternion())).toBe(true);
    m.scene.updateMatrixWorld(true);
    const wp = (b: string) => m.getBoneNode(b)!.getWorldPosition(new THREE.Vector3());
    expect(wp("leftHand").x).toBeGreaterThan(0.5);
    expect(wp("rightHand").x).toBeLessThan(-0.5);
    expect(wp("leftToes").z).toBeGreaterThan(wp("leftFoot").z);
  });

  it("is mirror-symmetric", () => {
    m.scene.updateMatrixWorld(true);
    for (const b of P.bones.filter((b) => b.side === "left")) {
      const l = m.getBoneNode(b.bone)!.getWorldPosition(new THREE.Vector3());
      const r = m.getBoneNode(b.bone.replace(/^left/, "right"))!.getWorldPosition(new THREE.Vector3());
      expect(r.x).toBeCloseTo(-l.x, 9);
      expect(r.y).toBeCloseTo(l.y, 9);
      expect(r.z).toBeCloseTo(l.z, 9);
    }
  });

  it("can be posed: leftUpperLeg.flexion moves the foot forward", () => {
    applyPose(m, { "leftUpperLeg.flexion": 60 });
    m.scene.updateMatrixWorld(true);
    expect(m.getBoneNode("leftFoot")!.getWorldPosition(new THREE.Vector3()).z).toBeGreaterThan(0.2);
    applyPose(m, {});
  });
});

describe("box man joint shapes follow the muscles", () => {
  const m = createBoxman(P);
  const node = (b: string) => m.getBoneNode(b)!;
  const Y = new THREE.Vector3(0, 1, 0);
  /** Joint meshes directly under `parent`, located at `at` (local position). */
  const jointsAt = (parent: THREE.Object3D, at: THREE.Vector3, type: string) =>
    parent.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry.type === type && c.position.distanceTo(at) < 1e-9);
  const worldAxis = (mesh: THREE.Mesh) => Y.clone().applyQuaternion(mesh.getWorldQuaternion(new THREE.Quaternion()));

  it("3 DoF and hips: a ball", () => {
    for (const b of ["hips", "spine", "head", "leftUpperArm", "rightUpperLeg"]) {
      expect(jointsAt(node(b), new THREE.Vector3(), "SphereGeometry"), b).toHaveLength(1);
      expect(jointsAt(node(b), new THREE.Vector3(), "CylinderGeometry"), b).toHaveLength(0);
    }
  });

  it("1 DoF: one cylinder along the muscle axis", () => {
    for (const b of ["leftIndexDistal", "rightThumbProximal", "leftToes"]) {
      const cyl = jointsAt(node(b), new THREE.Vector3(), "CylinderGeometry");
      expect(cyl, b).toHaveLength(1);
      expect(jointsAt(node(b), new THREE.Vector3(), "SphereGeometry"), b).toHaveLength(0);
      const a = P.boneMap.get(b)!.muscles[0]!.axis;
      m.scene.updateMatrixWorld(true);
      expect(Math.abs(worldAxis(cyl[0]!).dot(new THREE.Vector3(...a)))).toBeCloseTo(1, 9);
    }
  });

  it("2 DoF: outer cylinder on the parent, inner on the bone, both on the gimbal axes after posing", () => {
    applyPose(m, { "leftLowerArm.flexion": 30, "leftHand.flexion": 40, "leftHand.deviation": -15 });
    m.scene.updateMatrixWorld(true);
    const hand = node("leftHand");
    const outer = jointsAt(node("leftLowerArm"), hand.position, "CylinderGeometry");
    const inner = jointsAt(hand, new THREE.Vector3(), "CylinderGeometry");
    expect(outer).toHaveLength(1);
    expect(inner).toHaveLength(1);
    const parentQ = node("leftLowerArm").getWorldQuaternion(new THREE.Quaternion());
    const handQ = hand.getWorldQuaternion(new THREE.Quaternion());
    const [a1, a2] = P.boneMap.get("leftHand")!.muscles.map((x) => new THREE.Vector3(...x.axis));
    // ring 1 axis = parent world * a1 ; ring 2 axis = parent world * Q1 * a2 = bone world * a2
    expect(Math.abs(worldAxis(outer[0]!).dot(a1!.clone().applyQuaternion(parentQ)))).toBeCloseTo(1, 9);
    expect(Math.abs(worldAxis(inner[0]!).dot(a2!.clone().applyQuaternion(handQ)))).toBeCloseTo(1, 9);
    applyPose(m, {});
  });
});

describe("box man picking", () => {
  const m = createBoxman(P);
  const k = 0.8778; // default body scale (1.58 m, 6 heads)
  const fromFront = (x: number, y: number) => new THREE.Ray(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));

  it("picks the bone of the box under the ray", () => {
    m.scene.updateMatrixWorld(true);
    expect(m.pickBone!(fromFront(0.29 * k, 1.36 * k))).toBe("leftUpperArm");
    expect(m.pickBone!(fromFront(-0.55 * k, 1.36 * k))).toBe("rightLowerArm");
    expect(m.pickBone!(fromFront(0, 1.11 * k))).toBe("spine");
    expect(m.pickBone!(fromFront(0.09 * k, 0.3 * k))).toBe("leftLowerLeg");
    expect(m.pickBone!(fromFront(1.5, 1.0))).toBeUndefined();
  });

  it("follows the pose", () => {
    applyPose(m, { "leftUpperArm.abduction": -90 }); // arm straight down
    m.scene.updateMatrixWorld(true);
    expect(m.pickBone!(fromFront(0.29 * k, 1.36 * k))).not.toBe("leftUpperArm");
    expect(m.pickBone!(fromFront(0.16 * k, (1.36 - 0.13) * k))).toBe("leftUpperArm");
    applyPose(m, {});
  });
});

describe("box man hover highlight", () => {
  const m = createBoxman(P);
  const outlines = () => {
    const visible: string[] = [];
    m.scene.traverse((o) => {
      if (o instanceof THREE.LineSegments && o.visible) visible.push(o.parent!.userData.bone as string);
    });
    return visible;
  };

  it("shows a wireframe on the hovered bone's box only, and does not affect picking", () => {
    expect(outlines()).toEqual([]);
    m.setHover!("leftUpperArm");
    expect(outlines()).toEqual(["leftUpperArm"]);
    m.setHover!("head");
    expect(outlines()).toEqual(["head"]);
    m.scene.updateMatrixWorld(true);
    const ray = new THREE.Ray(new THREE.Vector3(0.29 * 0.8778, 1.36 * 0.8778, 5), new THREE.Vector3(0, 0, -1));
    expect(m.pickBone!(ray)).toBe("leftUpperArm");
    m.setHover!(undefined);
    expect(outlines()).toEqual([]);
  });
});
