import * as THREE from "three";

type V3 = readonly [number, number, number];

/**
 * The tips of a VRM's end bones: the top of the head, the finger tips and the toes' ends, measured on
 * its meshes at rest (boxman/README.md §4). VRM has no bone there, but the vertices an end bone moves
 * reach the tip. What cannot be measured is left out (the box man then uses fixed lengths).
 */

const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"];
/** A vertex is a bone's when at least this much of its weight is. */
const OWNED = 0.5;
/** The tip is the middle of the vertices this near the farthest one (m, base shape). */
const SLICE = 0.004;
/** The top of the head is looked for this near the head bone sideways: not on ears or horns (m, base shape). */
const CROWN_HALF = 0.03;
/** Lengths from the bone to the tip that are believed (m, base shape). */
const HEAD_RANGE = [0.05, 0.6] as const;
const FINGER_RANGE = [0.004, 0.1] as const;
const TOE_RANGE = [0.01, 0.5] as const;

interface End {
  /** The bone the tip belongs to. */
  bone: string;
  /** Nodes whose vertices count. */
  nodes: Set<THREE.Object3D>;
  /** Unit direction the tip is looked for in. */
  along: THREE.Vector3;
  range: readonly [number, number];
  points: THREE.Vector3[];
}

function subtree(...roots: Array<THREE.Object3D | null>): Set<THREE.Object3D> {
  const out = new Set<THREE.Object3D>();
  for (const r of roots) r?.traverse((o) => out.add(o));
  return out;
}

/** The end of the points in a direction: as far as the farthest, in the middle of those near it. */
function farthest(points: readonly THREE.Vector3[], along: THREE.Vector3, slice: number): THREE.Vector3 | undefined {
  let max = -Infinity;
  for (const p of points) max = Math.max(max, p.dot(along));
  if (!Number.isFinite(max)) return undefined;
  const mid = new THREE.Box3().setFromPoints(points.filter((p) => p.dot(along) >= max - slice)).getCenter(new THREE.Vector3());
  return mid.addScaledVector(along, max - mid.dot(along));
}

/** Give each end the world positions of the vertices its nodes own. */
function collect(root: THREE.Object3D, ends: readonly End[]): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const position = mesh.isMesh ? mesh.geometry.getAttribute("position") : undefined;
    if (!position) return;
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : undefined;
    // the end of each joint (-1: none); a mesh without a skin belongs to the node it hangs on
    const endOf = (node: THREE.Object3D) => ends.findIndex((e) => e.nodes.has(node));
    const joints = skinned?.skeleton.bones.map(endOf);
    const own = skinned ? -1 : endOf(mesh);
    if (joints ? joints.every((e) => e < 0) : own < 0) return;
    const index = skinned?.geometry.getAttribute("skinIndex");
    const weight = skinned?.geometry.getAttribute("skinWeight");
    if (joints && (!index || !weight)) return;
    const used = mesh.geometry.index ? new Set<number>(mesh.geometry.index.array) : undefined;
    for (let v = 0; v < position.count; v++) {
      if (used && !used.has(v)) continue;
      let end = own;
      if (joints) {
        const sum = new Map<number, number>();
        for (let c = 0; c < 4; c++) {
          const e = joints[index!.getComponent(v, c)] ?? -1;
          if (e >= 0) sum.set(e, (sum.get(e) ?? 0) + weight!.getComponent(v, c));
        }
        end = [...sum].find(([, w]) => w >= OWNED)?.[0] ?? -1;
      }
      if (end < 0) continue;
      // getVertexPosition: with the skin (at rest) and the morph targets applied
      ends[end]!.points.push(mesh.getVertexPosition(v, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
    }
  });
}

/**
 * bone -> its tip (T-Pose world position) for the head, the last bone of each finger and the toes (the
 * foot without Toes). `node`: the model's own (raw) humanoid bone nodes, at rest with up-to-date world
 * matrices, facing +Z; `k`: the body scale.
 */
export function measureTips(
  root: THREE.Object3D,
  node: (bone: string) => THREE.Object3D | null,
  k = 1,
): Map<string, V3> {
  const at = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  const ends: End[] = [];
  const head = node("head");
  // the head's own vertices: the nodes under it are hair, ears and eyes
  if (head) ends.push({ bone: "head", nodes: new Set([head]), along: new THREE.Vector3(0, 1, 0), range: HEAD_RANGE, points: [] });
  for (const side of ["left", "right"]) {
    for (const f of FINGERS) {
      const segs = f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
      const bones = segs.map((s) => `${side}${f}${s}`).filter((b) => node(b));
      const bone = bones[bones.length - 1];
      if (!bone) continue;
      const prev = node(bones[bones.length - 2] ?? `${side}Hand`);
      const along = prev ? at(node(bone)!).sub(at(prev)) : new THREE.Vector3();
      if (along.length() < 1e-4) continue;
      ends.push({ bone, nodes: subtree(node(bone)), along: along.normalize(), range: FINGER_RANGE, points: [] });
    }
    const foot = node(`${side}Foot`);
    const toes = node(`${side}Toes`);
    if (foot || toes) {
      const along = new THREE.Vector3(0, 0, 1);
      if (foot && toes) {
        const d = at(toes).sub(at(foot)).setY(0); // a foot turned out a little
        if (d.z > 0.01 * k) along.copy(d.normalize());
      }
      ends.push({ bone: toes ? `${side}Toes` : `${side}Foot`, nodes: subtree(foot, toes), along, range: TOE_RANGE, points: [] });
    }
  }
  collect(root, ends);

  const out = new Map<string, V3>();
  for (const e of ends) {
    const base = at(node(e.bone)!);
    const points = e.bone === "head" ? e.points.filter((p) => Math.abs(p.x - base.x) <= CROWN_HALF * k) : e.points;
    const tip = farthest(points, e.along, SLICE * k);
    if (!tip) continue;
    if (e.bone === "head") tip.set(base.x, tip.y, base.z); // straight up
    const length = tip.distanceTo(base);
    if (tip.clone().sub(base).dot(e.along) <= 0 || length < e.range[0] * k || length > e.range[1] * k) continue;
    out.set(e.bone, [tip.x, tip.y, tip.z]);
  }
  return out;
}
