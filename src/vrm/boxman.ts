import * as THREE from "three";
import { applyOverrides, type Profile } from "../muscles/profile";
import type { LoadedModel } from "./model";
import { BoxOutlines } from "./outline";

/**
 * Built-in placeholder humanoid ("box man"), shown before a VRM is loaded.
 * A port of the box humanoid of gltf_editor's vrm-pose (humanoid_model.py):
 * every humanoid bone is a node at its T-Pose position (+Z forward, +X = model's left, meters)
 * with identity rotation, holding a box from the bone to its tail, plus joint balls / hinges
 * and a static face. Same structure as a VRM 1.0 normalized rig.
 */

type V3 = readonly [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => scale(a, 1 / len(a));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const SIDES = [
  ["left", 1],
  ["right", -1],
] as const;
const HAND_X = 0.66;
const ARM_Y = 1.36;
const LOWER_ARM_X = 0.42;
/** lowerarm_twist: halfway along the forearm. */
const TWIST_X = (LOWER_ARM_X + HAND_X) / 2;
const FINGER_Z: Record<string, number> = { Index: 0.03, Middle: 0.01, Ring: -0.01, Little: -0.03 };
const FINGER_SEGMENTS = [0.035, 0.025, 0.02];
const THUMB_DIR: V3 = [Math.SQRT1_2, 0, Math.SQRT1_2];
const THUMB_SEGMENTS = [0.03, 0.03, 0.025];
const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"];

/** Linear RGB triples, or sRGB hex strings. By side, then the face parts and joints. */
const COLORS = {
  // the slider group colors (#98fb98 / #87cefa / #ffb6c1) with saturation x0.45 (same hue and lightness)
  center: "#b3e0b3", // trunk: green
  left: "#a7c7da", // +X: cool (blue)
  right: "#ebcacf", // -X: warm (pink)
  mouth: [0.1, 0.1, 0.12],
  eyeWhite: [0.95, 0.95, 0.95],
  iris: [0.03, 0.03, 0.05],
  brow: [0.08, 0.04, 0.02],
  joint: [0.05, 0.05, 0.055],
  /** a bone that is not driven directly (lowerarm_twist in the VRMC_node_constraint mode) */
  inactive: "#8a8a8a",
} as const;

/**
 * VRM 1.0 humanoid parent of each bone (parents listed before children).
 * With `twist` (profile synkai.lowerarm_twist/0.1), {side}LowerArmTwist sits between LowerArm and Hand.
 */
function boneParents(twist = false): Array<[string, string | null]> {
  const out: Array<[string, string | null]> = [
    ["hips", null],
    ["spine", "hips"],
    ["chest", "spine"],
    ["upperChest", "chest"],
    ["neck", "upperChest"],
    ["head", "neck"],
  ];
  for (const [side] of SIDES) {
    out.push(
      [`${side}UpperLeg`, "hips"],
      [`${side}LowerLeg`, `${side}UpperLeg`],
      [`${side}Foot`, `${side}LowerLeg`],
      [`${side}Toes`, `${side}Foot`],
      [`${side}Shoulder`, "upperChest"],
      [`${side}UpperArm`, `${side}Shoulder`],
      [`${side}LowerArm`, `${side}UpperArm`],
    );
    if (twist) out.push([`${side}LowerArmTwist`, `${side}LowerArm`], [`${side}Hand`, `${side}LowerArmTwist`]);
    else out.push([`${side}Hand`, `${side}LowerArm`]);
    for (const f of FINGERS) {
      const segs = f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
      let parent = `${side}Hand`;
      for (const s of segs) {
        out.push([`${side}${f}${s}`, parent]);
        parent = `${side}${f}${s}`;
      }
    }
  }
  return out;
}

/** T-Pose world position of every bone (base shape). */
function boneHeads(twist = false): Map<string, V3> {
  const h = new Map<string, V3>([
    ["hips", [0, 0.95, 0]],
    ["spine", [0, 1.05, 0]],
    ["chest", [0, 1.17, 0]],
    ["upperChest", [0, 1.29, 0]],
    ["neck", [0, 1.42, 0]],
    ["head", [0, 1.5, 0]],
  ]);
  for (const [side, s] of SIDES) {
    h.set(`${side}UpperLeg`, [s * 0.09, 0.9, 0]);
    h.set(`${side}LowerLeg`, [s * 0.09, 0.5, 0]);
    h.set(`${side}Foot`, [s * 0.09, 0.08, 0]);
    h.set(`${side}Toes`, [s * 0.09, 0.02, 0.12]);
    h.set(`${side}Shoulder`, [s * 0.02, ARM_Y, 0]);
    h.set(`${side}UpperArm`, [s * 0.16, ARM_Y, 0]);
    h.set(`${side}LowerArm`, [s * LOWER_ARM_X, ARM_Y, 0]);
    if (twist) h.set(`${side}LowerArmTwist`, [s * TWIST_X, ARM_Y, 0]);
    h.set(`${side}Hand`, [s * HAND_X, ARM_Y, 0]);
    for (const [finger, z] of Object.entries(FINGER_Z)) {
      let x = HAND_X + 0.08;
      ["Proximal", "Intermediate", "Distal"].forEach((seg, i) => {
        h.set(`${side}${finger}${seg}`, [s * x, ARM_Y, z]);
        x += FINGER_SEGMENTS[i]!;
      });
    }
    let p: V3 = [HAND_X + 0.02, ARM_Y - 0.01, 0.03];
    ["Metacarpal", "Proximal", "Distal"].forEach((seg, i) => {
      h.set(`${side}Thumb${seg}`, [s * p[0], p[1], p[2]]);
      p = add(p, scale(THUMB_DIR, THUMB_SEGMENTS[i]!));
    });
  }
  return h;
}

/** End of each bone's box (base shape). */
function boneTails(h: Map<string, V3>): Map<string, V3> {
  const g = (b: string) => h.get(b)!;
  const t = new Map<string, V3>([
    ["hips", g("spine")],
    ["spine", g("chest")],
    ["chest", g("upperChest")],
    ["upperChest", g("neck")],
    ["neck", g("head")],
    ["head", [0, 1.72, 0]],
  ]);
  for (const [side, s] of SIDES) {
    t.set(`${side}UpperLeg`, g(`${side}LowerLeg`));
    t.set(`${side}LowerLeg`, g(`${side}Foot`));
    t.set(`${side}Foot`, g(`${side}Toes`));
    t.set(`${side}Toes`, [s * 0.09, 0.02, 0.18]);
    t.set(`${side}Shoulder`, g(`${side}UpperArm`));
    t.set(`${side}UpperArm`, g(`${side}LowerArm`));
    if (h.has(`${side}LowerArmTwist`)) {
      t.set(`${side}LowerArm`, g(`${side}LowerArmTwist`));
      t.set(`${side}LowerArmTwist`, g(`${side}Hand`));
    } else {
      t.set(`${side}LowerArm`, g(`${side}Hand`));
    }
    t.set(`${side}Hand`, g(`${side}MiddleProximal`));
    for (const f of FINGERS) {
      const segs = f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
      for (let i = 0; i + 1 < segs.length; i++) t.set(`${side}${f}${segs[i]}`, g(`${side}${f}${segs[i + 1]}`));
      const last = g(`${side}${f}${segs[segs.length - 1]}`);
      const dir: V3 = f === "Thumb" ? [s * THUMB_DIR[0], 0, THUMB_DIR[2]] : [s, 0, 0];
      t.set(`${side}${f}${segs[segs.length - 1]}`, add(last, scale(dir, 0.02)));
    }
  }
  return t;
}

// Body shape: base proportions (head bottom at 1.5 m, 0.22 m head) scaled to height / head count.
const BASE_HEIGHT = 1.72;
const BASE_HEAD = 0.22;
const BASE_HEAD_Y = BASE_HEIGHT - BASE_HEAD;
const DEFAULT_HEIGHT = 1.58;
const DEFAULT_HEADS = 6.0;

class BodyShape {
  constructor(
    readonly height = DEFAULT_HEIGHT,
    readonly heads = DEFAULT_HEADS,
  ) {}
  get head() {
    return this.height / Math.max(this.heads, 1);
  }
  get bodyScale() {
    return (this.height - this.head) / BASE_HEAD_Y;
  }
  get headScale() {
    return this.head / BASE_HEAD;
  }
  /** Base-shape position of (a part of) bone in this shape. The head scales about the head bone. */
  point(bone: string, p: V3): V3 {
    if (bone === "head") return add([0, this.height - this.head, 0], scale(sub(p, [0, BASE_HEAD_Y, 0]), this.headScale));
    return scale(p, this.bodyScale);
  }
  width(bone: string) {
    return bone === "head" ? this.headScale : this.bodyScale;
  }
}

// Joint balls: one at each bone's head, half buried in the bone's box; hinge cylinders at elbows,
// knees and finger joints after the first. The box ends a gap before the next ball.
const BALL_SIZE = 0.5;
const BALL_MAX = 0.2;
const BALL_LIMIT = 0.025;
const BALL_GAP = 1.15;
const CYLINDER_OVERHANG = 0.0004;

export function halfWidth(bone: string, length: number): number {
  if (bone === "head") return 0.09;
  if (["hips", "spine", "chest", "upperChest"].includes(bone)) return 0.07;
  return Math.min(Math.max(length * 0.2, 0.007), 0.05);
}

// Face parts in head space (base shape), in front of the head box.
const FACE_BOXES: Array<[keyof typeof COLORS, V3, V3]> = [
  ["eyeWhite", [0.035, 0.12, 0.095], [0.015, 0.012, 0.005]],
  ["eyeWhite", [-0.035, 0.12, 0.095], [0.015, 0.012, 0.005]],
  ["iris", [0.035, 0.12, 0.1005], [0.007, 0.009, 0.001]],
  ["iris", [-0.035, 0.12, 0.1005], [0.007, 0.009, 0.001]],
  ["mouth", [0, 0.05, 0.095], [0.03, 0.006, 0.005]],
  ["brow", [0.035, 0.145, 0.095], [0.018, 0.003, 0.004]],
  ["brow", [-0.035, 0.145, 0.095], [0.018, 0.003, 0.004]],
];

/** Box from head to tail with gltf_editor's orientation (axes: side, third, along). */
export function segmentBox(head: V3, tail: V3, half: number, mat: THREE.Material, geoms: THREE.BufferGeometry[]): THREE.Mesh {
  const d = sub(tail, head);
  const along = norm(d);
  const up: V3 = Math.abs(along[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const side = norm(cross(up, along));
  const third = cross(along, side);
  const geom = new THREE.BoxGeometry(half * 2, half * 2, len(d));
  geoms.push(geom);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...side), new THREE.Vector3(...third), new THREE.Vector3(...along)));
  mesh.position.set(...add(head, scale(d, 0.5)));
  return mesh;
}

export function createBoxman(profile: Profile, shape = new BodyShape()): LoadedModel {
  const scene = new THREE.Group();
  scene.name = "boxman";
  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const material = (c: string | readonly number[]) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
    if (typeof c === "string") m.color.set(c); // sRGB hex
    else m.color.setRGB(c[0]!, c[1]!, c[2]!, THREE.LinearSRGBColorSpace);
    mats.push(m);
    return m;
  };
  const sideMat = { center: material(COLORS.center), left: material(COLORS.left), right: material(COLORS.right) };
  const jointMat = material(COLORS.joint);
  const inactiveMat = material(COLORS.inactive);

  /** Mark a mesh as belonging to a bone, for picking. */
  const tag = <T extends THREE.Object3D>(o: T, bone: string): T => {
    o.userData.bone = bone;
    return o;
  };
  const raycaster = new THREE.Raycaster();

  // hover (yellow) / selection (pink) wireframes on the bone's box, as in vrm-pose
  const boxes = new Map<string, THREE.Mesh>();
  const outlines = new BoxOutlines(boxes, false);
  const twist = profile.boneMap.has("leftLowerArmTwist");
  const parents = boneParents(twist);
  const effective = applyOverrides(profile, { presentBones: new Set(parents.map(([b]) => b)) });
  const baseHeads = boneHeads(twist);
  const baseTails = boneTails(baseHeads);
  const heads = new Map([...baseHeads].map(([b, p]) => [b, shape.point(b, p)] as const));
  const tails = new Map([...baseTails].map(([b, p]) => [b, shape.point(b, p)] as const));

  // Length that sets a bone's box width: the split forearm (lowerarm_twist) keeps the whole forearm's width.
  const widthLength = (bone: string) => {
    const side = bone.startsWith("left") ? "left" : "right";
    if (twist && /^(left|right)LowerArm(Twist)?$/.test(bone)) return len(sub(baseHeads.get(`${side}Hand`)!, baseHeads.get(`${side}LowerArm`)!));
    return len(sub(baseTails.get(bone)!, baseHeads.get(bone)!));
  };

  // ball radius at each bone's head
  const balls = new Map<string, number>();
  for (const [bone] of tails) {
    const length = len(sub(baseTails.get(bone)!, baseHeads.get(bone)!));
    const half = halfWidth(bone, widthLength(bone));
    balls.set(bone, Math.min(half * BALL_SIZE, length * BALL_MAX, BALL_LIMIT) * shape.width(bone));
  }
  const ballAt = (p: V3) => {
    for (const [bone, r] of balls) if (len(sub(heads.get(bone)!, p)) < 1e-6) return r;
    return 0;
  };

  /**
   * Joint shape at a bone's head, matching its muscles (degrees of freedom):
   * 3 (or none: hips/root) = ball; 1 = hinge cylinder along the muscle axis;
   * 2 = two crossed cylinders, gimbal style: the outer axis is fixed to the parent bone,
   * the inner one moves with the bone (so both always lie on the actual rotation axes).
   * An axis along the bone (twist) is shown as a collar around the box instead of a buried cylinder.
   * `defs`: the profile whose muscles the joint shows (the control profile; see setControlProfile).
   */
  type JointArgs = [node: THREE.Object3D, parentNode: THREE.Object3D | undefined, along: V3, half: number, r: number];
  const jointArgs = new Map<string, JointArgs>();
  /** bone -> its joint meshes and how many muscles they show */
  const joints = new Map<string, { meshes: THREE.Mesh[]; dof: number }>();
  const enabledMuscles = (defs: Profile, bone: string) => (defs.boneMap.get(bone)?.muscles ?? []).filter((m) => effective.limits.has(m.name));
  const addJoint = (bone: string, node: THREE.Object3D, parentNode: THREE.Object3D | undefined, along: V3, half: number, r: number, defs: Profile = profile) => {
    jointArgs.set(bone, [node, parentNode, along, half, r]);
    const muscles = enabledMuscles(defs, bone);
    const meshes: THREE.Mesh[] = [];
    joints.set(bone, { meshes, dof: muscles.length });
    if (muscles.length === 0 || muscles.length >= 3) {
      const geom = new THREE.SphereGeometry(r, 10, 6);
      geoms.push(geom);
      // a 3-DOF ball is the trunk's green; the hips (root, no muscles) ball stays dark
      const ball = tag(new THREE.Mesh(geom, muscles.length >= 3 ? sideMat.center : jointMat), bone);
      node.add(ball);
      meshes.push(ball);
      return;
    }
    muscles.forEach((m, i) => {
      const outer = muscles.length === 2 && i === 0 && parentNode;
      const twist = Math.abs(m.axis[0] * along[0] + m.axis[1] * along[1] + m.axis[2] * along[2]) > 0.7;
      const geom = twist
        ? new THREE.CylinderGeometry(half * 1.3, half * 1.3, r * 0.8, 16) // collar
        : new THREE.CylinderGeometry(r, r, 2 * (half + CYLINDER_OVERHANG), 12); // hinge across the box
      geoms.push(geom);
      const mesh = tag(new THREE.Mesh(geom, jointMat), bone); // the outer cylinder still belongs to this bone
      meshes.push(mesh);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...m.axis));
      if (outer) {
        // fixed in the parent frame at this bone's head (bone frames are aligned with the model at rest)
        mesh.position.copy(node.position);
        parentNode.add(mesh);
      } else {
        node.add(mesh);
      }
    });
  };

  const nodes = new Map<string, THREE.Object3D>();
  for (const [bone, parent] of parents) {
    const head = heads.get(bone)!;
    const tail = tails.get(bone)!;
    const node = new THREE.Object3D();
    node.name = bone;
    const parentHead = parent ? heads.get(parent)! : ([0, 0, 0] as V3);
    node.position.set(...sub(head, parentHead));
    (parent ? nodes.get(parent)! : scene).add(node);
    nodes.set(bone, node);

    const side = bone.startsWith("left") ? "left" : bone.startsWith("right") ? "right" : "center";
    const half = halfWidth(bone, widthLength(bone)) * shape.width(bone);
    // the box starts at the head ball's center and ends a gap before the tail ball
    const span = sub(tail, head);
    const length = len(span);
    let start = 0;
    let end = BALL_GAP * ballAt(tail);
    if (start + end > length * 0.8) {
      const k = (length * 0.8) / (start + end);
      start *= k;
      end *= k;
    }
    const unit = scale(span, 1 / length);
    // node-local coordinates (identity rotation): relative to the head
    const box = tag(segmentBox(scale(unit, start), sub(span, scale(unit, end)), half, sideMat[side], geoms), bone);
    node.add(box);
    boxes.set(bone, box);

    addJoint(bone, node, parent ? nodes.get(parent)! : undefined, norm(span), half, balls.get(bone)!);
  }

  // static face (expressions are out of scope for this demo)
  const face = new THREE.Group();
  face.name = "Face";
  const faceMats = new Map<string, THREE.Material>();
  for (const [kind, center, half] of FACE_BOXES) {
    let m = faceMats.get(kind);
    if (!m) faceMats.set(kind, (m = material(COLORS[kind])));
    const geom = new THREE.BoxGeometry(...scale(half, 2 * shape.headScale));
    geoms.push(geom);
    const mesh = new THREE.Mesh(geom, m);
    mesh.position.set(...scale(center, shape.headScale));
    face.add(mesh);
  }
  face.traverse((o) => tag(o, "head"));
  nodes.get("head")!.add(face);

  return {
    label: "ボックスマン",
    scene,
    getBoneNode: (bone) => nodes.get(bone) ?? null,
    setHover: (bone) => outlines.setHover(bone),
    setSelected: (bone) => outlines.setSelected(bone),
    setControlProfile: (defs) => {
      // rebuild the joints whose degrees of freedom changed (lowerarm_twist constraint mode: the hand
      // becomes 3-DOF). Bones the control profile does not have keep their joint.
      for (const [bone, args] of jointArgs) {
        if (!defs.boneMap.has(bone)) continue;
        const cur = joints.get(bone)!;
        if (enabledMuscles(defs, bone).length === cur.dof) continue;
        for (const m of cur.meshes) {
          m.removeFromParent();
          m.geometry.dispose();
          geoms.splice(geoms.indexOf(m.geometry), 1);
        }
        addJoint(bone, ...args, defs);
      }
    },
    setBoneInactive: (bone, inactive) => {
      const box = boxes.get(bone);
      if (!box) return;
      const side = bone.startsWith("left") ? "left" : bone.startsWith("right") ? "right" : "center";
      box.material = inactive ? inactiveMat : sideMat[side];
    },
    pickBone: (ray) => {
      raycaster.ray.copy(ray);
      for (const hit of raycaster.intersectObject(scene, true)) {
        const bone = hit.object.userData.bone as string | undefined;
        if (bone) return bone;
      }
      return undefined;
    },
    update: () => {},
    dispose: () => {
      outlines.dispose();
      for (const g of geoms) g.dispose();
      for (const m of mats) m.dispose();
    },
    extension: { present: false, overrides: {}, poses: [], diagnostics: [] },
    effective,
    turnedY180: false,
    restHipsPosition: nodes.get("hips")!.position.clone(),
    diagnostics: [],
  };
}
