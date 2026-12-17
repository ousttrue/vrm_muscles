import * as THREE from "three";
import { VRMNodeConstraintManager, VRMRollConstraint, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import type { Profile } from "../muscles/profile";
import { twistBones, type TwistBone } from "../muscles/twist";

/**
 * lowerarm_twist experiment on a loaded VRM (lowerarm_twist/README.md, not part of the spec).
 *
 * VRM humanoid has no forearm twist bone, so this sets up, at load time, what a model would carry
 * as the VRMC_node_constraint-1.0 fallback:
 *
 * - raw rig: a helper bone "<side>LowerArmTwist" under the raw Hand's parent (the raw LowerArm, or a
 *   non-humanoid node between it and the Hand), halfway to the Hand, with its rest world rotation
 *   aligned to the model frame (so its local X is the spec's twist axis);
 * - skin: on the forearm, part of each vertex's LowerArm weight moves to the helper, growing linearly
 *   from 0 at the elbow to all of it at the wrist. Non-humanoid nodes between LowerArm and Hand
 *   (e.g. a model's own "forearm.twist" that nothing drives) move rigidly with the LowerArm, so their
 *   weights count as LowerArm weights: they are merged into it first, then ramped the same way;
 * - constraint: a roll constraint (source: raw Hand, rollAxis X, weight 1) makes the helper copy the
 *   hand's roll, so the skin twists gradually along the forearm instead of only at the wrist.
 *
 * `constraintEnabled` switches how the helper is driven: true = by the roll constraint (what a VRM
 * player does); false = directly by the twist bone's rotation, as if the helper were a real
 * lowerarm_twist humanoid bone.
 *
 * On the pose side, the profile's twist bone exists as a proxy node in the normalized rig
 * (LowerArm -> proxy -> Hand), so the gizmo and picking see the same hierarchy as on the box man.
 * The raw rig only has LowerArm -> Hand, so before each vrm.update() the twist is folded into the
 * hand's normalized rotation (q_hand' = q_twist * q_hand), the VRM-facing form; then the constraint
 * spreads it back over the forearm skin.
 */
export interface LowerArmTwistRig {
  /** Normalized proxy node of a twist bone, or undefined for other bones. */
  getBoneNode(bone: string): THREE.Object3D | undefined;
  /** Wraps vrm.update(dt): fold, update, unfold, then drive the helpers (constraint or direct). */
  update(vrmUpdate: () => void): void;
  /** true: helpers follow the hand by the roll constraint; false: helpers copy the twist bone. */
  constraintEnabled: boolean;
  /** One line per side, for the UI. */
  readonly summary: string[];
  /** The VRMC_node_constraint-1.0 extension each helper node would carry in the glTF. */
  readonly constraintJson: Array<{ node: string; extensions: unknown }>;
  /** What the setup adds to the model's glTF JSON, as an excerpt (JSON with `…` and comments), for the UI. */
  readonly gltfExcerpt: string;
}

/** The parts of the model's glTF JSON the excerpt refers to. */
export interface GltfJsonLike {
  nodes?: ReadonlyArray<{ name?: string; extensions?: Record<string, unknown> }>;
  skins?: ReadonlyArray<{ joints?: readonly number[] }>;
  extensionsUsed?: readonly string[];
}

interface Side {
  def: TwistBone;
  proxy: THREE.Object3D;
  normHand: THREE.Object3D;
  savedHand: THREE.Quaternion;
  /** the node the twist drives: the added helper or the model's own twist bone */
  target: THREE.Object3D;
  targetRest: THREE.Quaternion;
  restWorld: THREE.Quaternion;
  restWorldInv: THREE.Quaternion;
  /** raw LowerArm, then the non-humanoid nodes down to the Hand's parent */
  chain: THREE.Object3D[];
  /** true: a helper was added (and weights moved); false: the model's own twist bone is used */
  added: boolean;
}

/** A helper bone and what it is set up from. */
interface HelperDef {
  helper: THREE.Bone;
  rawHand: THREE.Object3D;
  name: string;
  /** raw LowerArm, then the non-humanoid nodes down to the Hand's parent */
  chain: THREE.Object3D[];
}

interface Ramp {
  /** skeleton indices of the forearm bones (LowerArm and nodes between it and the Hand) */
  lower: number[];
  helper: number;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  name: string;
}

function isAncestor(a: THREE.Object3D, o: THREE.Object3D): boolean {
  for (let p = o.parent; p; p = p.parent) if (p === a) return true;
  return false;
}

/**
 * Must be called right after loading (rest pose), after VRMUtils.combineSkeletons.
 * `nodeIndex` maps a raw node to its glTF node index (for the constraint JSON), if known.
 */
export function setupLowerArmTwist(
  vrm: VRM,
  profile: Profile,
  nodeIndex: (o: THREE.Object3D) => number | undefined = () => undefined,
  /** VRM 0.x turned to face +Z: the normalized frame is the world frame turned 180° about Y. */
  turnedY180 = false,
  /** The model's glTF JSON, for the excerpt's node / skin indices and the model's own constraints. */
  gltfJson: GltfJsonLike = {},
): LowerArmTwistRig {
  const sides: Side[] = [];
  const proxies = new Map<string, THREE.Object3D>();
  const manager = new VRMNodeConstraintManager();
  const summary: string[] = [];
  const constraintJson: LowerArmTwistRig["constraintJson"] = [];
  const excerpt: ExcerptNode[] = [];
  /** the node's name in the glTF (three.js sanitizes names, e.g. "forearm.twist.L" -> "forearmtwistL") */
  const gltfName = (o: THREE.Object3D) => {
    const i = nodeIndex(o);
    return (i !== undefined ? gltfJson.nodes?.[i]?.name : undefined) ?? o.name;
  };
  /** raw LowerArm -> helper bone */
  const helpers = new Map<THREE.Object3D, HelperDef>();
  const humanoidRaw = new Set<THREE.Object3D>();
  for (const b of Object.values(vrm.humanoid.rawHumanBones)) if (b?.node) humanoidRaw.add(b.node);
  const meshes: THREE.SkinnedMesh[] = [];
  vrm.scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });

  vrm.scene.updateMatrixWorld(true);
  for (const def of twistBones(profile)) {
    const h = vrm.humanoid;
    const normLower = h.getNormalizedBoneNode(def.parent as VRMHumanBoneName);
    const normHand = h.getNormalizedBoneNode(def.child as VRMHumanBoneName);
    const rawLower = h.getRawBoneNode(def.parent as VRMHumanBoneName);
    const rawHand = h.getRawBoneNode(def.child as VRMHumanBoneName);
    if (!normLower || !normHand || !rawLower || !rawHand || normHand.parent !== normLower) continue;
    // raw LowerArm and the non-humanoid nodes between it and the Hand
    const chain: THREE.Object3D[] = [];
    for (let o = rawHand.parent; o && o !== rawLower; o = o.parent) chain.push(o);
    if (!rawHand.parent || !isAncestor(rawLower, rawHand)) continue;
    chain.push(rawLower);
    chain.reverse(); // rawLower first
    const handParent = rawHand.parent;

    // normalized rig: LowerArm -> proxy (halfway) -> Hand
    const proxy = new THREE.Object3D();
    proxy.name = `Normalized_${def.twist}`;
    const mid = normHand.position.clone().multiplyScalar(0.5);
    proxy.position.copy(mid);
    normLower.add(proxy);
    proxy.add(normHand);
    normHand.position.sub(mid);
    proxies.set(def.twist, proxy);

    const src = nodeIndex(rawHand);
    const source = { index: src, name: gltfName(rawHand) };
    const own = findOwnTwist(rawLower, rawHand, humanoidRaw, meshes, nodeIndex, gltfJson);
    let target: THREE.Object3D;
    let rollAxis: RollAxis;
    let weight: number;
    if (own) {
      // the model's own twist bone: a roll constraint on it, no node added, its weights as authored
      target = own.node;
      rollAxis = own.existing?.rollAxis ?? own.rollAxis;
      weight = own.existing?.weight ?? 1;
      const name = gltfName(own.node);
      const roll = { source: src ?? rawHand.name, rollAxis, weight };
      if (own.existing) {
        summary.push(`${def.twist}: 既存ノード ${name} の roll constraint（source ${def.child}, ${rollAxis}, weight ${weight}）をそのまま使います（変更なし）`);
      } else {
        summary.push(`${def.twist}: 既存ノード ${name} に roll constraint（source ${def.child}, ${rollAxis}, weight 1）を付けます。ノードの追加とウェイトの変更はしません（このノードのウェイト ${own.weighted} 頂点をそのまま使います）`);
      }
      constraintJson.push({ node: `${name}（既存ノード${own.existing ? "・設定済み" : ""}）`, extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { roll } } } });
      excerpt.push({ kind: "existing", name, index: nodeIndex(own.node), source, rollAxis, weight, unchanged: !!own.existing });
    } else {
      // raw rig: helper bone under the Hand's parent, halfway to Hand, rest world rotation = model frame.
      // Sharing the Hand's parent frame makes the roll constraint (computed in the destination's rest frame
      // from the source's local rotation) exact.
      const elbow = rawLower.getWorldPosition(new THREE.Vector3());
      const wrist = rawHand.getWorldPosition(new THREE.Vector3());
      const helperWorld = new THREE.Matrix4().makeTranslation(elbow.clone().add(wrist).multiplyScalar(0.5));
      const local = handParent.matrixWorld.clone().invert().multiply(helperWorld);
      const helper = new THREE.Bone();
      helper.name = def.twist;
      local.decompose(helper.position, helper.quaternion, helper.scale);
      handParent.add(helper);
      helper.updateMatrixWorld(true);
      helpers.set(rawLower, { helper, rawHand, name: def.twist, chain });
      target = helper;
      rollAxis = "X";
      weight = 1;
      constraintJson.push({
        node: `${def.twist}（${gltfName(handParent)} の子、${gltfName(rawLower)} と ${gltfName(rawHand)} の中点）`,
        extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { roll: { source: src ?? rawHand.name, rollAxis, weight } } } },
      });
      excerpt.push({
        kind: "added",
        name: def.twist,
        parent: { index: nodeIndex(handParent), name: gltfName(handParent) },
        source,
        translation: helper.position.toArray(),
        rotation: helper.quaternion.toArray() as [number, number, number, number],
      });
    }
    // a constraint the model already has is run by the model's own manager (in vrm.update)
    if (!own?.existing) {
      const c = new VRMRollConstraint(target, rawHand);
      c.rollAxis = rollAxis;
      c.weight = weight;
      manager.addConstraint(c);
    }
    const restWorld = target.getWorldQuaternion(new THREE.Quaternion());
    sides.push({
      def,
      proxy,
      normHand,
      savedHand: new THREE.Quaternion(),
      target,
      targetRest: target.quaternion.clone(),
      restWorld,
      restWorldInv: restWorld.clone().invert(),
      chain,
      added: !own,
    });
  }
  manager.setInitState();

  const reweighted = reweightSkins(vrm.scene, helpers);
  sides.forEach((s, i) => {
    if (!s.added) return;
    const r = reweighted.get(s.def.twist) ?? { vertices: 0, rigidToHelper: 0, rigidKept: 0 };
    const extra = s.chain.slice(1);
    const merged = extra.length ? `（中間ノード ${extra.map(gltfName).join(", ")} のウェイトも前腕として扱う）` : "";
    const rigid = r.rigidToHelper + r.rigidKept;
    const parts = rigid ? `。固い部品 ${rigid} 個は補間せず、手首側の ${r.rigidToHelper} 個は補助ボーン、肘側の ${r.rigidKept} 個は前腕にまるごと付ける` : "";
    summary.splice(i, 0, `${s.def.twist}: 補助ノード + roll constraint（source ${s.def.child}, X, weight 1）、ウェイト移動 ${r.vertices} 頂点${merged}${parts}`);
  });

  const delta = new THREE.Quaternion();
  const rig: LowerArmTwistRig = {
    getBoneNode: (bone) => proxies.get(bone),
    constraintEnabled: false,
    update(vrmUpdate) {
      for (const s of sides) {
        s.savedHand.copy(s.normHand.quaternion);
        s.normHand.quaternion.premultiply(s.proxy.quaternion);
      }
      vrmUpdate();
      for (const s of sides) s.normHand.quaternion.copy(s.savedHand);
      if (rig.constraintEnabled) {
        manager.update();
      } else {
        // drive the twist node directly: the twist in the world frame, expressed in the node's rest frame
        for (const s of sides) {
          const q = s.proxy.quaternion;
          delta.set(turnedY180 ? -q.x : q.x, q.y, turnedY180 ? -q.z : q.z, q.w);
          delta.premultiply(s.restWorldInv).multiply(s.restWorld);
          s.target.quaternion.copy(s.targetRest).multiply(delta);
        }
      }
    },
    summary,
    constraintJson,
    gltfExcerpt: gltfExcerpt(excerpt, gltfJson),
  };
  return rig;
}

type RollAxis = "X" | "Y" | "Z";

interface OwnTwist {
  node: THREE.Object3D;
  /** the node's local axis along the forearm */
  rollAxis: RollAxis;
  /** vertices with a weight on the node */
  weighted: number;
  /** the model already has a roll constraint from the Hand on it */
  existing?: { rollAxis: RollAxis; weight: number } | undefined;
}

/** Largest angle between the forearm and the twist node's local axis. */
const OWN_TWIST_MAX_AXIS_DEG = 10;
/** Largest distance of the twist node from the elbow-wrist line, as a fraction of the forearm length. */
const OWN_TWIST_MAX_OFFSET = 0.15;

/**
 * The model's own forearm twist bone, if it has one that a roll constraint can drive as is: a
 * non-humanoid sibling of the Hand (same parent, so the constraint is exact; not on the Hand's path, so
 * the Hand does not inherit the roll), on the elbow-wrist line, with a local axis along the forearm, and
 * with skin weights. A node with another constraint is left alone. Name hints (twist / roll) come first,
 * then the node with more weighted vertices.
 */
export function findOwnTwist(
  rawLower: THREE.Object3D,
  rawHand: THREE.Object3D,
  humanoidRaw: ReadonlySet<THREE.Object3D>,
  meshes: readonly THREE.SkinnedMesh[],
  nodeIndex: (o: THREE.Object3D) => number | undefined,
  json: GltfJsonLike,
): OwnTwist | undefined {
  const parent = rawHand.parent;
  if (!parent) return undefined;
  const elbow = rawLower.getWorldPosition(new THREE.Vector3());
  const forearm = rawHand.getWorldPosition(new THREE.Vector3()).sub(elbow);
  const length = forearm.length();
  if (length < 1e-6) return undefined;
  const dir = forearm.clone().divideScalar(length);
  const handIndex = nodeIndex(rawHand);
  const found: Array<OwnTwist & { hint: boolean }> = [];
  for (const o of parent.children) {
    if (o === rawHand || humanoidRaw.has(o) || (o as THREE.Mesh).isMesh) continue;
    const rel = o.getWorldPosition(new THREE.Vector3()).sub(elbow);
    const t = rel.dot(dir) / length;
    const offset = rel.clone().sub(dir.clone().multiplyScalar(rel.dot(dir))).length() / length;
    if (t <= 0 || t > 1 || offset > OWN_TWIST_MAX_OFFSET) continue;
    const q = o.getWorldQuaternion(new THREE.Quaternion());
    let best: RollAxis = "X";
    let bestDot = -1;
    for (const [axis, v] of [["X", [1, 0, 0]], ["Y", [0, 1, 0]], ["Z", [0, 0, 1]]] as const) {
      const d = Math.abs(new THREE.Vector3(...v).applyQuaternion(q).dot(dir));
      if (d > bestDot) [best, bestDot] = [axis, d];
    }
    if (bestDot < Math.cos((OWN_TWIST_MAX_AXIS_DEG * Math.PI) / 180)) continue;
    const weighted = countWeighted(meshes, o);
    if (weighted === 0) continue;
    const i = nodeIndex(o);
    const ext = i !== undefined ? json.nodes?.[i]?.extensions?.VRMC_node_constraint : undefined;
    let existing: OwnTwist["existing"];
    if (ext) {
      const roll = (ext as { constraint?: { roll?: { source?: number; rollAxis?: RollAxis; weight?: number } } }).constraint?.roll;
      if (!roll || roll.source !== handIndex || handIndex === undefined) continue; // driven by something else
      existing = { rollAxis: roll.rollAxis ?? "X", weight: roll.weight ?? 1 };
    }
    found.push({ node: o, rollAxis: best, weighted, existing, hint: /twist|roll/i.test(o.name) });
  }
  found.sort((a, b) => Number(b.hint) - Number(a.hint) || b.weighted - a.weighted);
  const f = found[0];
  return f && { node: f.node, rollAxis: f.rollAxis, weighted: f.weighted, existing: f.existing };
}

/** Vertices with a weight on the node, over the skinned meshes (each geometry once). */
function countWeighted(meshes: readonly THREE.SkinnedMesh[], node: THREE.Object3D): number {
  let n = 0;
  const seen = new Set<THREE.BufferGeometry>();
  for (const mesh of meshes) {
    const bi = mesh.skeleton.bones.indexOf(node as THREE.Bone);
    if (bi < 0 || seen.has(mesh.geometry)) continue;
    seen.add(mesh.geometry);
    const si = mesh.geometry.getAttribute("skinIndex");
    const sw = mesh.geometry.getAttribute("skinWeight");
    if (!si || !sw) continue;
    for (let v = 0; v < si.count; v++) {
      for (let c = 0; c < 4; c++) {
        if (si.getComponent(v, c) === bi && sw.getComponent(v, c) > 0) {
          n++;
          break;
        }
      }
    }
  }
  return n;
}

type ExcerptNode =
  | {
      kind: "added";
      name: string;
      parent: { index: number | undefined; name: string };
      source: { index: number | undefined; name: string };
      translation: number[];
      rotation: [number, number, number, number];
    }
  | {
      kind: "existing";
      name: string;
      index: number | undefined;
      source: { index: number | undefined; name: string };
      rollAxis: RollAxis;
      weight: number;
      /** the model already has this constraint */
      unchanged: boolean;
    };

/**
 * The glTF JSON the setup corresponds to, as an excerpt: the added nodes (appended after the model's
 * nodes) with their VRMC_node_constraint, their parents' children, and the skins that get them as joints;
 * the model's own twist nodes with the constraint they get (or already have).
 * `…` stands for what is already there; `/* … *\/` comments name nodes.
 */
export function gltfExcerpt(nodes: readonly ExcerptNode[], json: GltfJsonLike): string {
  if (nodes.length === 0) return "";
  const num = (x: number) => String(Math.round(x * 1e4) / 1e4 || 0); // 4 decimals, no -0
  const vec = (v: readonly number[]) => `[${v.map(num).join(", ")}]`;
  const ref = (r: { index: number | undefined; name: string }) => (r.index !== undefined ? `${r.index} /* ${r.name} */` : JSON.stringify(r.name));
  const constraint = (source: { index: number | undefined; name: string }, rollAxis: string, weight: number, indent: string) => [
    `${indent}"extensions": {`,
    `${indent}  "VRMC_node_constraint": {`,
    `${indent}    "specVersion": "1.0",`,
    `${indent}    "constraint": { "roll": { "source": ${ref(source)}, "rollAxis": "${rollAxis}", "weight": ${weight} } }`,
    `${indent}  }`,
    `${indent}}`,
  ];
  const added = nodes.filter((n) => n.kind === "added");
  const existing = nodes.filter((n) => n.kind === "existing");
  if (added.length === 0 && existing.every((n) => n.unchanged)) {
    return existing.map((n) => `/* ${n.index !== undefined ? `${n.index}: ` : ""}${n.name}: 既存の roll constraint（source ${n.source.name}, ${n.rollAxis}, weight ${n.weight}）をそのまま使用。glTF の変更なし */`).join("\n");
  }
  const base = json.nodes?.length;
  const indexOf = (i: number) => (base !== undefined ? base + i : undefined);
  const lines: string[] = ["{"];
  if (!json.extensionsUsed?.includes("VRMC_node_constraint")) lines.push(`  "extensionsUsed": [ …, "VRMC_node_constraint" ],`);
  lines.push(`  "nodes": [`, "    …,");
  const items: string[][] = [];
  for (const n of existing) {
    const at = n.index !== undefined ? `/* ${n.index}: ${n.name}（既存${n.unchanged ? "・変更なし" : "。constraint を追加"}） */` : `/* ${n.name}（既存） */`;
    items.push([`    ${at} {`, `      …,`, ...constraint(n.source, n.rollAxis, n.weight, "      "), `    }`]);
  }
  // parents of added nodes: one children line per parent
  const byParent = new Map<string, { parent: { index: number | undefined; name: string }; added: string[] }>();
  added.forEach((n, i) => {
    const key = `${n.parent.index ?? n.parent.name}`;
    const e = byParent.get(key) ?? { parent: n.parent, added: [] };
    e.added.push(String(indexOf(i) ?? JSON.stringify(n.name)));
    byParent.set(key, e);
  });
  for (const { parent, added: a } of byParent.values()) {
    const at = parent.index !== undefined ? `/* ${parent.index}: ${parent.name} */` : `/* ${parent.name} */`;
    items.push([`    ${at} { …, "children": [ …, ${a.join(", ")} ] }`]);
  }
  added.forEach((n, i) => {
    const at = indexOf(i) !== undefined ? `/* ${indexOf(i)} (追加) */ ` : "/* 追加 */ ";
    items.push([
      `    ${at}{`,
      `      "name": ${JSON.stringify(n.name)},`,
      `      "translation": ${vec(n.translation)},`,
      `      "rotation": ${vec(n.rotation)},`,
      ...constraint(n.source, "X", 1, "      "),
      `    }`,
    ]);
  });
  items.forEach((it, k) => {
    if (k + 1 < items.length) it[it.length - 1] += ",";
    lines.push(...it);
  });
  lines.push(added.length ? "  ]," : "  ]");
  if (added.length) {
    // skins whose joints include a parent (the Hand's parent): the helpers become joints too
    const skins: string[] = [];
    (json.skins ?? []).forEach((skin, si) => {
      const a = added.map((n, i) => (n.parent.index !== undefined && skin.joints?.includes(n.parent.index) ? indexOf(i) : undefined)).filter((x) => x !== undefined);
      if (a.length) skins.push(`    /* ${si} */ { …, "joints": [ …, ${a.join(", ")} ] }`);
    });
    if (skins.length) lines.push(`  "skins": [`, "    …,", skins.join(",\n"), "  ],");
    lines.push(`  "meshes": "…（前腕の頂点の JOINTS_0 / WEIGHTS_0 を書き換え）"`);
  }
  lines.push("}");
  return lines.join("\n");
}

/** A rigid piece longer than this (fraction of the forearm) is treated as skin and blended. */
const RIGID_MAX_SPAN = 0.5;

/** What reweightSkins did for one helper. */
export interface Reweighted {
  /** vertices whose weights changed */
  vertices: number;
  /** rigid parts moved whole to the helper (centre on the wrist side) */
  rigidToHelper: number;
  /** rigid parts left whole on the forearm (centre on the elbow side) */
  rigidKept: number;
}

/**
 * Move part of the LowerArm skin weight to the helper bones. For a vertex at t ∈ [0, 1] along
 * elbow -> wrist (bind pose), weight w on LowerArm becomes w(1 - t) on LowerArm and w·t on the helper.
 *
 * Rigid parts are not blended: a connected piece of mesh (vertices at the same position count as
 * connected, so UV seams do not split it) whose every vertex has a single influence, on a forearm bone,
 * and that spans at most RIGID_MAX_SPAN of the forearm (a long piece, such as a sleeve, is skin) moves whole to the helper if its centre is on the wrist side (t ≥ 0.5) and stays whole on the forearm
 * otherwise. Blending it would bend it, and shrink it towards the axis as the skin does (linear blend
 * skinning); whole, it keeps its shape and stays outside the shrinking skin.
 *
 * Skeletons that contain a LowerArm get the helper appended (inverse bind matrix derived from the
 * LowerArm's).
 */
export function reweightSkins(
  root: THREE.Object3D,
  helpers: ReadonlyMap<THREE.Object3D, HelperDef>,
): Map<string, Reweighted> {
  const counts = new Map<string, Reweighted>();
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });

  /** old skeleton -> new skeleton and, per helper, its bone index and the ramp (bind space) */
  const rebuilt = new Map<THREE.Skeleton, { skeleton: THREE.Skeleton; ramps: Ramp[] }>();
  for (const mesh of meshes) {
    const old = mesh.skeleton;
    if (rebuilt.has(old)) continue;
    const bones = [...old.bones];
    const inverses = old.boneInverses.map((m) => m.clone());
    const ramps: Ramp[] = [];
    for (const [rawLower, { helper, rawHand, name, chain }] of helpers) {
      // forearm bones in this skeleton (LowerArm and the nodes between it and the Hand); the first is the reference
      const forearm = chain.map((o) => bones.indexOf(o as THREE.Bone)).filter((i) => i >= 0);
      if (forearm.length === 0) continue;
      const li = forearm[0]!;
      // helper_bind_world = ref_bind_world * (ref_rest_world⁻¹ * helper_rest_world)  =>  inverse = rel⁻¹ * ref_inverse
      const rel = bones[li]!.matrixWorld.clone().invert().multiply(helper.matrixWorld);
      const hInv = rel.clone().invert().multiply(inverses[li]!);
      const hi = bones.length;
      bones.push(helper);
      inverses.push(hInv);
      const lowerIndex = bones.indexOf(rawLower as THREE.Bone);
      const elbow =
        lowerIndex >= 0
          ? new THREE.Vector3().setFromMatrixPosition(inverses[lowerIndex]!.clone().invert())
          : helper.worldToLocal(rawLower.getWorldPosition(new THREE.Vector3())).applyMatrix4(hInv.clone().invert());
      const handIndex = bones.indexOf(rawHand as THREE.Bone);
      const wrist =
        handIndex >= 0
          ? new THREE.Vector3().setFromMatrixPosition(inverses[handIndex]!.clone().invert())
          : new THREE.Vector3().setFromMatrixPosition(hInv.clone().invert()).multiplyScalar(2).sub(elbow);
      ramps.push({ lower: forearm, helper: hi, elbow, wrist, name });
    }
    rebuilt.set(old, { skeleton: ramps.length ? new THREE.Skeleton(bones, inverses) : old, ramps });
  }

  const done = new Set<THREE.BufferGeometry>();
  const p = new THREE.Vector3();
  for (const mesh of meshes) {
    const entry = rebuilt.get(mesh.skeleton)!;
    if (entry.ramps.length === 0) continue;
    const geom = mesh.geometry;
    if (!done.has(geom)) {
      done.add(geom);
      let skinIndex = geom.getAttribute("skinIndex") as THREE.BufferAttribute;
      const skinWeight = geom.getAttribute("skinWeight") as THREE.BufferAttribute;
      const position = geom.getAttribute("position") as THREE.BufferAttribute;
      if (!skinIndex || !skinWeight || !position) continue;
      const maxIndex = entry.skeleton.bones.length - 1;
      if (skinIndex.array instanceof Uint8Array && maxIndex > 255) {
        const wide = new THREE.Uint16BufferAttribute(skinIndex.count * 4, 4);
        for (let i = 0; i < skinIndex.count; i++) wide.setXYZW(i, skinIndex.getX(i), skinIndex.getY(i), skinIndex.getZ(i), skinIndex.getW(i));
        geom.setAttribute("skinIndex", wide);
        skinIndex = wide;
      }
      const island = islandsOf(geom, position);
      for (const r of entry.ramps) {
        const d = r.wrist.clone().sub(r.elbow);
        const dd = d.lengthSq();
        if (dd < 1e-12) continue;
        const tOf = (v: number) => p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix).sub(r.elbow).dot(d) / dd;
        // rigid islands: every vertex a single influence on a forearm bone; t of the island's centre
        const rigid = new Map<number, { sum: number; n: number; min: number; max: number }>();
        const notRigid = new Set<number>();
        for (let v = 0; v < position.count; v++) {
          const id = island[v]!;
          if (notRigid.has(id)) continue;
          let single = -1;
          let count = 0;
          for (let c = 0; c < 4; c++) {
            if (skinWeight.getComponent(v, c) > 0) {
              count++;
              single = skinIndex.getComponent(v, c);
            }
          }
          if (count !== 1 || !r.lower.includes(single)) {
            notRigid.add(id);
            rigid.delete(id);
            continue;
          }
          const e = rigid.get(id) ?? { sum: 0, n: 0, min: Infinity, max: -Infinity };
          const t = tOf(v);
          e.sum += t;
          e.n++;
          e.min = Math.min(e.min, t);
          e.max = Math.max(e.max, t);
          rigid.set(id, e);
        }
        const rigidT = new Map<number, number>();
        const stat = counts.get(r.name) ?? { vertices: 0, rigidToHelper: 0, rigidKept: 0 };
        for (const [id, e] of rigid) {
          if (e.max - e.min > RIGID_MAX_SPAN) continue;
          const whole = e.sum / e.n >= 0.5 ? 1 : 0;
          rigidT.set(id, whole);
          if (whole) stat.rigidToHelper++;
          else stat.rigidKept++;
        }
        let n = 0;
        for (let v = 0; v < position.count; v++) {
          const idx = [skinIndex.getX(v), skinIndex.getY(v), skinIndex.getZ(v), skinIndex.getW(v)];
          const w = [skinWeight.getX(v), skinWeight.getY(v), skinWeight.getZ(v), skinWeight.getW(v)];
          // merge the forearm influences (rigid with each other) into the first of them
          let k = -1;
          for (let i = 0; i < 4; i++) {
            if (!r.lower.includes(idx[i]!) || !(w[i]! > 0)) continue;
            if (k < 0) k = i;
            else {
              w[k] = w[k]! + w[i]!;
              w[i] = 0;
            }
          }
          if (k < 0) continue;
          const t = rigidT.get(island[v]!) ?? Math.min(1, Math.max(0, tOf(v)));
          const share = w[k]! * t;
          if (share < 1e-4) continue;
          if (share >= w[k]! - 1e-6) {
            // all of it: the forearm slot becomes the helper's
            idx[k] = r.helper;
            skinIndex.setXYZW(v, idx[0]!, idx[1]!, idx[2]!, idx[3]!);
            skinWeight.setXYZW(v, w[0]!, w[1]!, w[2]!, w[3]!);
            n++;
            continue;
          }
          // a free slot, or else the smallest other influence (dropped, then renormalized)
          let j = w.findIndex((x, i) => i !== k && x === 0);
          if (j < 0) {
            j = -1;
            for (let i = 0; i < 4; i++) if (i !== k && (j < 0 || w[i]! < w[j]!)) j = i;
          }
          w[k] = w[k]! - share;
          idx[j] = r.helper;
          w[j] = share;
          const sum = w[0]! + w[1]! + w[2]! + w[3]!;
          skinIndex.setXYZW(v, idx[0]!, idx[1]!, idx[2]!, idx[3]!);
          skinWeight.setXYZW(v, w[0]! / sum, w[1]! / sum, w[2]! / sum, w[3]! / sum);
          n++;
        }
        stat.vertices += n;
        counts.set(r.name, stat);
      }
      skinIndex.needsUpdate = true;
      skinWeight.needsUpdate = true;
    }
    if (mesh.skeleton !== entry.skeleton) mesh.bind(entry.skeleton, mesh.bindMatrix);
  }
  return counts;
}

/**
 * Connected pieces of a mesh: an id per vertex. Vertices joined by a triangle, or at the same position
 * (UV / normal seams duplicate vertices), are in the same piece.
 */
export function islandsOf(geom: THREE.BufferGeometry, position: THREE.BufferAttribute): Int32Array {
  const count = position.count;
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const index = geom.getIndex();
  const tris = index ? index.count : count;
  const at = (i: number) => (index ? index.getX(i) : i);
  for (let i = 0; i + 2 < tris; i += 3) {
    union(at(i), at(i + 1));
    union(at(i + 1), at(i + 2));
  }
  const byPosition = new Map<string, number>();
  for (let v = 0; v < count; v++) {
    const key = `${position.getX(v).toFixed(5)},${position.getY(v).toFixed(5)},${position.getZ(v).toFixed(5)}`;
    const other = byPosition.get(key);
    if (other === undefined) byPosition.set(key, v);
    else union(v, other);
  }
  const out = new Int32Array(count);
  for (let v = 0; v < count; v++) out[v] = find(v);
  return out;
}
