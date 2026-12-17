import * as THREE from "three";
import { halfWidth, segmentBox } from "./boxman";
import { BoxOutlines } from "./outline";

/**
 * Invisible "box man" fitted to a loaded model's skeleton, used to pick bones by their body part.
 * One box per bone, from the bone's head to its tail (the main child bone, or a fixed end),
 * attached to the normalized bone node so it follows the pose. The boxes are not drawn; the hovered
 * one shows a yellow wireframe drawn through the skin.
 */

type V3 = [number, number, number];

export interface PickBoxes {
  pickBone(ray: THREE.Ray): string | undefined;
  setHover(bone: string | undefined): void;
  setSelected(bone: string | undefined): void;
  dispose(): void;
}

/** Main child candidates: the box goes from the bone to the first one the model has. */
function childCandidates(bone: string): string[] {
  const side = bone.startsWith("left") ? "left" : bone.startsWith("right") ? "right" : "";
  const base = bone.slice(side.length);
  const s = (n: string) => side + n;
  const map: Record<string, string[]> = {
    hips: ["spine"],
    spine: ["chest", "upperChest", "neck"],
    chest: ["upperChest", "neck"],
    upperChest: ["neck"],
    neck: ["head"],
    Shoulder: [s("UpperArm")],
    UpperArm: [s("LowerArm")],
    LowerArm: [s("LowerArmTwist"), s("Hand")], // LowerArmTwist: lowerarm_twist experiment only
    LowerArmTwist: [s("Hand")],
    Hand: [s("MiddleProximal"), s("IndexProximal"), s("RingProximal"), s("LittleProximal")],
    UpperLeg: [s("LowerLeg")],
    LowerLeg: [s("Foot")],
    Foot: [s("Toes")],
    ThumbMetacarpal: [s("ThumbProximal"), s("ThumbDistal")],
    ThumbProximal: [s("ThumbDistal")],
  };
  const m = /^(Index|Middle|Ring|Little)(Proximal|Intermediate)$/.exec(base);
  if (m) return m[2] === "Proximal" ? [s(m[1] + "Intermediate"), s(m[1] + "Distal")] : [s(m[1] + "Distal")];
  return map[base] ?? [];
}

/** Parent used to continue the direction of a leaf bone (fingertips, toes, hand without fingers). */
function directionParent(bone: string): string | undefined {
  const side = bone.startsWith("left") ? "left" : bone.startsWith("right") ? "right" : "";
  const base = bone.slice(side.length);
  if (base === "Hand") return side + "LowerArm";
  if (base === "Toes") return side + "Foot";
  if (base === "Foot") return side + "LowerLeg";
  const m = /^(Thumb|Index|Middle|Ring|Little)(Metacarpal|Proximal|Intermediate|Distal)$/.exec(base);
  if (m) {
    const chain = m[1] === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
    const i = chain.indexOf(m[2]!);
    return i > 0 ? side + m[1] + chain[i - 1] : side + "Hand";
  }
  return undefined;
}

const BASE_HIPS_Y = 0.95; // box man base shape, for scaling the box widths

/**
 * Build pick boxes for `bones` (hips + profile bones). Must be called while the model is at rest
 * (normalized bones with identity rotation), e.g. right after loading.
 */
export function createPickBoxes(bones: readonly string[], getBoneNode: (bone: string) => THREE.Object3D | null, sceneRoot: THREE.Object3D): PickBoxes {
  sceneRoot.updateMatrixWorld(true);
  const world = new Map<string, THREE.Vector3>();
  for (const b of bones) {
    const n = getBoneNode(b);
    if (n) world.set(b, n.getWorldPosition(new THREE.Vector3()));
  }
  const hips = world.get("hips");
  const k = hips && hips.y > 0.1 ? hips.y / BASE_HIPS_Y : 1;
  const sceneQ = sceneRoot.getWorldQuaternion(new THREE.Quaternion());
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3(0, 0, 1); // the model faces +Z in the world (VRM 0.x is rotated)

  const tailOf = (bone: string, head: THREE.Vector3): THREE.Vector3 | undefined => {
    for (const c of childCandidates(bone)) {
      const p = world.get(c);
      if (p && p.distanceTo(head) > 1e-4) return p.clone();
    }
    if (bone === "head") return head.clone().addScaledVector(up, 0.22 * k);
    const dp = directionParent(bone);
    const parentPos = dp ? world.get(dp) : undefined;
    if (!parentPos) return undefined;
    let dir = head.clone().sub(parentPos);
    let length = 0.02 * k; // fingertips
    if (bone.endsWith("Hand")) length = 0.08 * k;
    if (bone.endsWith("Toes")) {
      dir.y = 0; // toes: forward, along the ground
      length = 0.06 * k;
    }
    if (bone.endsWith("Foot")) {
      dir = forward.clone();
      length = 0.12 * k;
    }
    if (dir.lengthSq() < 1e-10) return undefined;
    return head.clone().addScaledVector(dir.normalize(), length);
  };

  const hidden = new THREE.MeshBasicMaterial({ visible: false }); // not drawn, still raycast
  const geoms: THREE.BufferGeometry[] = [];
  const boxes = new Map<string, THREE.Mesh>();
  for (const [bone, head] of world) {
    const tail = tailOf(bone, head);
    const node = getBoneNode(bone)!;
    if (!tail) continue;
    const length = head.distanceTo(tail) / k;
    let half = halfWidth(bone, length) * k;
    if (bone === "head") half = 0.09 * k;
    // node-local coordinates: at rest the node's world rotation is the scene's rotation
    const toLocal = (p: THREE.Vector3): V3 => {
      const v = p.clone().sub(head).applyQuaternion(sceneQ.clone().invert());
      return [v.x, v.y, v.z];
    };
    const box = segmentBox([0, 0, 0], toLocal(tail), half, hidden, geoms);
    box.userData.bone = bone;
    node.add(box);
    boxes.set(bone, box);
  }
  const meshes = [...boxes.values()];

  const raycaster = new THREE.Raycaster();
  const outlines = new BoxOutlines(boxes, true);
  return {
    pickBone(ray) {
      raycaster.ray.copy(ray);
      const hit = raycaster.intersectObjects(meshes, false)[0];
      return hit?.object.userData.bone as string | undefined;
    },
    setHover: (bone) => outlines.setHover(bone),
    setSelected: (bone) => outlines.setSelected(bone),
    dispose() {
      outlines.dispose();
      for (const b of meshes) b.removeFromParent();
      for (const g of geoms) g.dispose();
      hidden.dispose();
    },
  };
}
