import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P } from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { applyPose } from "../src/vrm/model";
import { createPickBoxes } from "../src/vrm/pickBoxes";

const BONES = ["hips", ...P.bones.map((b) => b.bone)];
const k = 0.8778; // box man default body scale
const fromFront = (x: number, y: number) => new THREE.Ray(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));

/** A bare skeleton (no meshes) with the box man's joint positions; optionally in a VRM 0.x-like turned frame. */
function skeleton(turned: boolean) {
  const src = createBoxman(P);
  const root = new THREE.Group();
  const nodes = new Map<string, THREE.Object3D>();
  const copy = (from: THREE.Object3D, to: THREE.Object3D) => {
    for (const c of from.children) {
      if (!BONES.includes(c.name)) continue;
      const n = new THREE.Object3D();
      n.name = c.name;
      n.position.copy(c.position);
      if (turned) n.position.set(-c.position.x, c.position.y, -c.position.z);
      to.add(n);
      nodes.set(c.name, n);
      copy(c, n);
    }
  };
  copy(src.scene, root);
  if (turned) root.rotation.y = Math.PI; // like VRMUtils.rotateVRM0
  return { root, get: (b: string) => nodes.get(b) ?? null };
}

describe("pick boxes fitted to a skeleton", () => {
  for (const turned of [false, true]) {
    it(`pick bones by body part${turned ? " (VRM 0.x frame)" : ""}`, () => {
      const { root, get } = skeleton(turned);
      const pick = createPickBoxes(BONES, get, root);
      root.updateMatrixWorld(true);
      expect(pick.pickBone(fromFront(0.29 * k, 1.36 * k))).toBe("leftUpperArm");
      expect(pick.pickBone(fromFront(-0.55 * k, 1.36 * k))).toBe("rightLowerArm");
      expect(pick.pickBone(fromFront(0, 1.11 * k))).toBe("spine");
      expect(pick.pickBone(fromFront(0.09 * k, 0.3 * k))).toBe("leftLowerLeg");
      expect(pick.pickBone(fromFront(0, 1.41))).toBe("head"); // head joint 1.317 m, box ~0.19 m tall
      expect(pick.pickBone(fromFront(1.5, 1.0))).toBeUndefined();
    });
  }

  it("is not drawn, follows the pose, and shows a hover wireframe", () => {
    const m = createBoxman(P);
    // use the box man's own nodes as the skeleton, but only the pick boxes for picking
    const pick = createPickBoxes(BONES, m.getBoneNode, m.scene);
    const boxes: THREE.Mesh[] = [];
    m.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.material as THREE.Material).visible === false) boxes.push(o);
    });
    expect(boxes.length).toBe(BONES.length);
    applyPose(m, { "leftUpperArm.abduction": -90 });
    m.scene.updateMatrixWorld(true);
    expect(pick.pickBone(fromFront(0.16 * k, (1.36 - 0.13) * k))).toBe("leftUpperArm");
    pick.setHover("leftUpperArm");
    const lines: THREE.LineSegments[] = [];
    m.scene.traverse((o) => o instanceof THREE.LineSegments && o.visible && lines.push(o));
    expect(lines.map((l) => l.parent!.userData.bone)).toContain("leftUpperArm");
    pick.dispose();
    applyPose(m, {});
  });
});
