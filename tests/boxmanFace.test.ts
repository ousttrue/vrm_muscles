// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P } from "../src/muscles";
import { boxmanBodyScale, boxmanParams, createBoxman } from "../src/vrm/boxman";
import { EXPRESSION_PRESETS, EYEBALL_RADIUS, LOOK_OUTPUT_DEG } from "../src/vrm/boxmanFace";

const wp = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

describe("box man parameters (boxman/README.md §2)", () => {
  it("defaults: the base shape times the body scale", () => {
    const p = boxmanParams();
    const k = boxmanBodyScale(1.58, 6);
    expect(p).toMatchObject({ height: 1.58, heads: 6 });
    expect(p.shoulderWidth).toBeCloseTo(0.32 * k, 12);
    expect(p.legLength).toBeCloseTo(0.9 * k, 12);
  });

  it("puts the bones where the parameters say, mirror-symmetric", () => {
    const params = { height: 1.8, heads: 7, shoulderWidth: 0.4, hipWidth: 0.25, armLength: 0.6, legLength: 0.95 };
    const m = createBoxman(P, params);
    m.scene.updateMatrixWorld(true);
    const at = (b: string) => wp(m.getBoneNode(b)!);
    expect(at("leftUpperArm").x - at("rightUpperArm").x).toBeCloseTo(0.4, 9);
    expect(at("leftUpperLeg").x - at("rightUpperLeg").x).toBeCloseTo(0.25, 9);
    expect(at("leftHand").distanceTo(at("leftUpperArm"))).toBeCloseTo(0.6, 9);
    expect(at("leftUpperLeg").y).toBeCloseTo(0.95, 9);
    expect(at("head").y).toBeCloseTo(1.8 - 1.8 / 7, 9);
    // the head box reaches the height
    const box = new THREE.Box3().setFromObject(m.scene);
    expect(box.max.y).toBeCloseTo(1.8, 6);
    for (const b of P.bones.filter((b) => b.side === "left")) {
      const l = at(b.bone);
      const r = at(b.bone.replace(/^left/, "right"));
      expect(r.x).toBeCloseTo(-l.x, 9);
      expect(r.y).toBeCloseTo(l.y, 9);
      expect(r.z).toBeCloseTo(l.z, 9);
    }
    // the trunk stays in order between the legs and the head
    const ys = ["hips", "spine", "chest", "upperChest", "neck", "head"].map((b) => at(b).y);
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
    expect(ys[0]!).toBeGreaterThan(at("leftUpperLeg").y);
  });
});

describe("box man expressions (§5)", () => {
  const m = createBoxman(P);
  const face = m.scene.getObjectByName("Face")!.children[0] as THREE.Mesh;
  const iris = m.getBoneNode("leftEye")!.children[0] as THREE.Mesh;

  it("has every VRM 1.0 preset but neutral as a morph target", () => {
    expect(EXPRESSION_PRESETS).toHaveLength(17);
    expect(EXPRESSION_PRESETS).not.toContain("neutral");
    // (then the face anchor's: tests/faceAnchor.test.ts)
    expect(Object.keys(face.morphTargetDictionary!).slice(0, 17)).toEqual([...EXPRESSION_PRESETS]);
    for (const name of EXPRESSION_PRESETS) {
      const d = [face, iris].flatMap((mesh) => [...(mesh.geometry.morphAttributes.position![mesh.morphTargetDictionary![name]!]!.array as Float32Array)]);
      expect(d.some((v) => v !== 0), name).toBe(true);
    }
  });

  it("blink closes the lid over the white", () => {
    const geom = face.geometry;
    const pos = geom.getAttribute("position");
    const blink = geom.morphAttributes.position![face.morphTargetDictionary!.blink!]!;
    // the lowest vertex of the moved (lid) boxes reaches the white's bottom edge (0.12 - 0.015)
    let minY = Infinity;
    for (let i = 0; i < pos.count; i++) if (blink.getY(i) !== 0) minY = Math.min(minY, pos.getY(i) + blink.getY(i));
    expect(minY).toBeCloseTo(0.105, 6);
  });

  it("the emotions blend out blink and mouth (override = blend)", () => {
    const idx = face.morphTargetDictionary!;
    m.setExpression("blink", 1);
    m.setExpression("aa", 1);
    expect(face.morphTargetInfluences![idx.blink!]).toBe(1);
    m.setExpression("happy", 0.5);
    expect(face.morphTargetInfluences![idx.blink!]).toBeCloseTo(0.5, 12);
    expect(face.morphTargetInfluences![idx.aa!]).toBeCloseTo(0.5, 12);
    expect(face.morphTargetInfluences![idx.happy!]).toBe(0.5);
    for (const n of ["blink", "aa", "happy"] as const) m.setExpression(n, 0);
  });
});

describe("box man lookAt (§6)", () => {
  const m = createBoxman(P);
  const irisAt = () => {
    m.scene.updateMatrixWorld(true);
    return wp(m.getBoneNode("leftEye")!.children[0]!);
  };

  it("eye bones sit an eyeball radius behind the iris", () => {
    const eye = m.getBoneNode("leftEye")!;
    expect(eye.parent).toBe(m.getBoneNode("head"));
    m.scene.updateMatrixWorld(true);
    const headScale = 1.58 / 6 / 0.22;
    expect(irisAt().distanceTo(wp(eye))).toBeCloseTo(EYEBALL_RADIUS * headScale, 9);
  });

  it("yaw > 0 looks to the model's left, pitch > 0 up; the full input keeps the iris inside the white", () => {
    const rest = irisAt();
    const headScale = 1.58 / 6 / 0.22;
    m.setLookAt(90, 0);
    const left = irisAt();
    expect(left.x).toBeGreaterThan(rest.x);
    // moved by the room left in the white: (0.015 - 0.006) in the base head
    expect(left.x - rest.x).toBeCloseTo(EYEBALL_RADIUS * Math.sin((LOOK_OUTPUT_DEG.horizontal * Math.PI) / 180) * headScale, 9);
    expect(left.x - rest.x).toBeLessThanOrEqual(0.009 * headScale + 1e-9);
    m.setLookAt(0, 90);
    const up = irisAt();
    expect(up.y).toBeGreaterThan(rest.y);
    expect(up.y - rest.y).toBeLessThanOrEqual(0.007 * headScale + 1e-9);
    m.setLookAt(0, 180); // the input is clamped to 90°
    expect(irisAt().distanceTo(up)).toBeLessThan(1e-9);
    m.setLookAt(0, 0);
  });
});

describe("box man from a skeleton (§4)", () => {
  // a skeleton like a VRM's: the default box man's positions, moved and without some optional bones
  const base = createBoxman(P);
  base.scene.updateMatrixWorld(true);
  const missing = /^(upperChest|(left|right)(Toes|Shoulder|(Index|Middle|Ring|Little|Thumb)\w+))$/;
  const heads = new Map<string, readonly [number, number, number]>();
  for (const bone of ["hips", ...P.bones.map((b) => b.bone)]) {
    if (missing.test(bone)) continue;
    const p = wp(base.getBoneNode(bone)!);
    heads.set(bone, [p.x * 1.1, p.y * 1.1, p.z + 0.01]);
  }
  const headY = heads.get("head")![1];
  const sk = {
    heads,
    top: headY + 0.3,
    eye: { x: 0.04, y: 0.15 },
    lookAtInputMax: { horizontalInner: 90, horizontalOuter: 20, verticalDown: 90, verticalUp: 90 },
  };
  const m = createBoxman(P, { height: 1.2 }, sk);
  m.scene.updateMatrixWorld(true);

  it("puts the bones at the skeleton's positions; the parameters are ignored and measured", () => {
    for (const [bone, p] of heads) expect(wp(m.getBoneNode(bone)!).distanceTo(new THREE.Vector3(...p)), bone).toBeLessThan(1e-9);
    expect(m.fromSkeleton).toBe(true);
    expect(m.params.height).toBeCloseTo(headY + 0.3, 12);
    expect(m.params.heads).toBeCloseTo((headY + 0.3) / 0.3, 12);
    expect(m.params.shoulderWidth).toBeCloseTo(heads.get("leftUpperArm")![0] - heads.get("rightUpperArm")![0], 12);
    expect(new THREE.Box3().setFromObject(m.scene).max.y).toBeCloseTo(headY + 0.3, 6);
  });

  it("leaves out the missing bones: their muscles are disabled, children hang on the nearest ancestor", () => {
    for (const bone of ["upperChest", "leftToes", "rightShoulder", "leftIndexProximal"]) expect(m.getBoneNode(bone), bone).toBeNull();
    expect(m.effective.limits.has("upperChest.flexion")).toBe(false);
    expect(m.effective.limits.has("leftIndexProximal.curl")).toBe(false);
    expect(m.effective.limits.has("leftHand.flexion")).toBe(true);
    expect(m.getBoneNode("neck")!.parent).toBe(m.getBoneNode("chest"));
    expect(m.getBoneNode("leftUpperArm")!.parent).toBe(m.getBoneNode("chest"));
  });

  it("places the eyes as given, and uses the lookAt input range", () => {
    const head = m.getBoneNode("head")!;
    const eye = m.getBoneNode("leftEye")!;
    expect(eye.parent).toBe(head);
    expect(eye.position.x).toBeCloseTo(0.04, 9);
    expect(eye.position.y).toBeCloseTo(0.15, 9);
    // the left eye turning to +X is outward: input 20° is already the full output
    const at = () => {
      m.scene.updateMatrixWorld(true);
      return wp(eye.children[0]!);
    };
    m.setLookAt(20, 0);
    const a = at();
    m.setLookAt(90, 0);
    expect(at().distanceTo(a)).toBeLessThan(1e-9);
    m.setLookAt(0, 0);
  });
});
