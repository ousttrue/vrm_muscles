// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P } from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { measureTips } from "../src/vrm/tips";

type V3 = readonly [number, number, number];

/** A few bones in T-Pose (world positions) and the points skinned to them, off their bone. */
const BONES: Record<string, { at: V3; parent?: string }> = {
  hips: { at: [0, 0.95, 0] },
  head: { at: [0, 1.5, 0], parent: "hips" },
  hair: { at: [0, 1.7, 0], parent: "head" },
  leftHand: { at: [0.66, 1.36, 0], parent: "hips" },
  leftIndexProximal: { at: [0.74, 1.36, 0.03], parent: "leftHand" },
  leftIndexDistal: { at: [0.8, 1.36, 0.03], parent: "leftIndexProximal" },
  leftFoot: { at: [0.09, 0.08, 0], parent: "hips" },
  leftToes: { at: [0.09, 0.02, 0.12], parent: "leftFoot" },
};
const POINTS: Array<[string, V3]> = [
  ["head", [0.01, 0.25, 0.02]],
  ["head", [0.12, 0.4, 0]], // an ear: higher, at the side
  ["hair", [0, 0.3, 0]], // higher too, of a node under the head
  ["leftIndexDistal", [0.018, 0.004, 0]],
  ["leftIndexDistal", [0.02, -0.004, 0]],
  ["leftIndexDistal", [0.005, 0.01, 0]],
  ["leftFoot", [0, -0.05, 0.05]],
  ["leftToes", [-0.03, 0, 0.07]],
  ["leftToes", [0.03, 0.02, 0.07]],
];

function rig(points = POINTS, without: string[] = []) {
  const root = new THREE.Group();
  const nodes = new Map<string, THREE.Bone>();
  for (const [name, b] of Object.entries(BONES)) {
    if (without.includes(name)) continue;
    const node = new THREE.Bone();
    const parent = b.parent ? BONES[b.parent]!.at : ([0, 0, 0] as V3);
    node.position.set(b.at[0] - parent[0], b.at[1] - parent[1], b.at[2] - parent[2]);
    (b.parent ? nodes.get(b.parent)! : root).add(node);
    nodes.set(name, node);
  }
  root.updateMatrixWorld(true);
  const bones = [...nodes.values()];
  const names = [...nodes.keys()];
  const pts = points.filter(([b]) => nodes.has(b));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap(([b, p]) => p.map((c, i) => c + BONES[b]!.at[i]!)), 3));
  // 0.7 to the bone, 0.3 to the hips
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(pts.flatMap(([b]) => [names.indexOf(b), 0, 0, 0]), 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(pts.flatMap(() => [0.7, 0.3, 0, 0]), 4));
  const mesh = new THREE.SkinnedMesh(g);
  root.add(mesh);
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  root.updateMatrixWorld(true);
  return { root, node: (b: string) => (b === "hair" ? null : (nodes.get(b) ?? null)) };
}

const near = (got: V3 | undefined, want: V3) => {
  expect(got).toBeDefined();
  got!.forEach((c, i) => expect(c).toBeCloseTo(want[i]!, 5));
};

describe("tips of the end bones (boxman §4)", () => {
  it("measures the top of the head without ears and hair, the finger tip and the toes' end", () => {
    const { root, node } = rig();
    const tips = measureTips(root, node);
    expect([...tips.keys()].sort()).toEqual(["head", "leftIndexDistal", "leftToes"]);
    near(tips.get("head"), [0, 1.75, 0]);
    near(tips.get("leftIndexDistal"), [0.82, 1.36, 0.03]); // the middle of the end
    near(tips.get("leftToes"), [0.09, 0.03, 0.19]);
  });

  it("without Toes the tip is the foot's", () => {
    const { root, node } = rig([["leftFoot", [0, -0.05, 0.15]]], ["leftToes"]);
    const tips = measureTips(root, node);
    expect([...tips.keys()]).toEqual(["leftFoot"]);
    near(tips.get("leftFoot"), [0.09, 0.03, 0.15]);
  });

  it("a mesh without a skin is the bone's it is on, not its parent's; the lengths follow the body scale", () => {
    const { root, node } = rig([]);
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0.9, 0], 3));
    const skull = new THREE.Mesh(g);
    skull.position.copy(node("head")!.position);
    node("hips")!.add(skull);
    root.updateMatrixWorld(true);
    expect(measureTips(root, node, 2).size).toBe(0); // on the hips' node
    const onHead = (b: string) => (b === "head" ? skull : node(b));
    near(measureTips(root, onHead, 2).get("head"), [0, 2.4, 0]);
    expect(measureTips(root, onHead, 1).size).toBe(0); // 0.9 m: too long for this body
  });

  it("leaves out what no body has", () => {
    const { root, node } = rig([["head", [0, 5, 0]], ["leftIndexDistal", [-0.01, 0, 0]]]);
    expect(measureTips(root, node).size).toBe(0);
  });
});

describe("box man with tips", () => {
  const base = createBoxman(P);
  base.scene.updateMatrixWorld(true);
  const heads = new Map<string, V3>();
  for (const bone of ["hips", ...P.bones.map((b) => b.bone)]) {
    const p = base.getBoneNode(bone)!.getWorldPosition(new THREE.Vector3());
    heads.set(bone, [p.x, p.y, p.z]);
  }
  const reach = (tips?: ReadonlyMap<string, V3>) => {
    const m = createBoxman(P, {}, { heads, top: heads.get("head")![1] + 0.22, ...(tips ? { tips } : {}) });
    m.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m.scene, true);
    return { x: box.max.x, z: box.max.z };
  };

  it("the boxes of the fingers and toes end at the tips; without them, at the fixed lengths", () => {
    const middle = heads.get("leftMiddleDistal")!;
    const toes = heads.get("leftToes")!;
    const scale = heads.get("head")![1] / 1.5;
    const plain = reach();
    expect(plain.x).toBeCloseTo(middle[0] + 0.02 * scale, 5);
    expect(plain.z).toBeCloseTo(toes[2] + 0.06 * scale, 5);
    const tips = new Map<string, V3>([
      ["leftMiddleDistal", [middle[0] + 0.05, middle[1], middle[2]]],
      ["leftToes", [toes[0], toes[1], toes[2] + 0.1]],
    ]);
    const long = reach(tips);
    expect(long.x).toBeCloseTo(middle[0] + 0.05, 5);
    expect(long.z).toBeCloseTo(toes[2] + 0.1, 5);
  });
});
