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
  nodes?: ReadonlyArray<{ name?: string }>;
  skins?: ReadonlyArray<{ joints?: readonly number[] }>;
  extensionsUsed?: readonly string[];
}

interface Side {
  def: TwistBone;
  proxy: THREE.Object3D;
  normHand: THREE.Object3D;
  savedHand: THREE.Quaternion;
  helper: THREE.Bone;
  helperRest: THREE.Quaternion;
  /** raw LowerArm, then the non-humanoid nodes down to the Hand's parent */
  chain: THREE.Object3D[];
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
  /** The model's glTF JSON, for the excerpt's node / skin indices. */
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
    const helperParent = rawHand.parent;

    // normalized rig: LowerArm -> proxy (halfway) -> Hand
    const proxy = new THREE.Object3D();
    proxy.name = `Normalized_${def.twist}`;
    const mid = normHand.position.clone().multiplyScalar(0.5);
    proxy.position.copy(mid);
    normLower.add(proxy);
    proxy.add(normHand);
    normHand.position.sub(mid);
    proxies.set(def.twist, proxy);

    // raw rig: helper bone under the Hand's parent, halfway to Hand, rest world rotation = model frame.
    // Sharing the Hand's parent frame makes the roll constraint (computed in the destination's rest frame
    // from the source's local rotation) exact.
    const elbow = rawLower.getWorldPosition(new THREE.Vector3());
    const wrist = rawHand.getWorldPosition(new THREE.Vector3());
    const helperWorld = new THREE.Matrix4().makeTranslation(elbow.clone().add(wrist).multiplyScalar(0.5));
    const local = helperParent.matrixWorld.clone().invert().multiply(helperWorld);
    const helper = new THREE.Bone();
    helper.name = def.twist;
    local.decompose(helper.position, helper.quaternion, helper.scale);
    helperParent.add(helper);
    helper.updateMatrixWorld(true);
    helpers.set(rawLower, { helper, rawHand, name: def.twist, chain });
    sides.push({ def, proxy, normHand, savedHand: new THREE.Quaternion(), helper, helperRest: helper.quaternion.clone(), chain });

    const c = new VRMRollConstraint(helper, rawHand);
    c.rollAxis = "X";
    c.weight = 1;
    manager.addConstraint(c);

    const src = nodeIndex(rawHand);
    constraintJson.push({
      node: `${def.twist}（${gltfName(helperParent)} の子、${gltfName(rawLower)} と ${gltfName(rawHand)} の中点）`,
      extensions: { VRMC_node_constraint: { specVersion: "1.0", constraint: { roll: { source: src ?? rawHand.name, rollAxis: "X", weight: 1 } } } },
    });
    excerpt.push({
      name: def.twist,
      parent: { index: nodeIndex(helperParent), name: gltfName(helperParent) },
      source: { index: src, name: gltfName(rawHand) },
      translation: helper.position.toArray(),
      rotation: helper.quaternion.toArray() as [number, number, number, number],
    });
  }
  manager.setInitState();

  const moved = reweightSkins(vrm.scene, helpers);
  for (const s of sides) {
    const n = moved.get(s.def.twist) ?? 0;
    const extra = s.chain.slice(1);
    const merged = extra.length ? `（中間ノード ${extra.map(gltfName).join(", ")} のウェイトも前腕として扱う）` : "";
    summary.push(`${s.def.twist}: 補助ノード + roll constraint（source ${s.def.child}, X, weight 1）、ウェイト移動 ${n} 頂点${merged}`);
  }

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
        // The helper's rest frame is the world frame, so its local delta is the twist in the world frame.
        for (const s of sides) {
          const q = s.proxy.quaternion;
          delta.set(turnedY180 ? -q.x : q.x, q.y, turnedY180 ? -q.z : q.z, q.w);
          s.helper.quaternion.copy(s.helperRest).multiply(delta);
        }
      }
    },
    summary,
    constraintJson,
    gltfExcerpt: gltfExcerpt(excerpt, gltfJson),
  };
  return rig;
}

interface ExcerptNode {
  name: string;
  parent: { index: number | undefined; name: string };
  source: { index: number | undefined; name: string };
  translation: number[];
  rotation: [number, number, number, number];
}

/**
 * The glTF JSON the setup corresponds to, as an excerpt: the added nodes (appended after the model's
 * nodes) with their VRMC_node_constraint, their parents' children, and the skins that get them as joints.
 * `…` stands for what is already there; `/* … *\/` comments name nodes.
 */
export function gltfExcerpt(nodes: readonly ExcerptNode[], json: GltfJsonLike): string {
  if (nodes.length === 0) return "";
  const num = (x: number) => String(Math.round(x * 1e4) / 1e4 || 0); // 4 decimals, no -0
  const vec = (v: readonly number[]) => `[${v.map(num).join(", ")}]`;
  const ref = (r: { index: number | undefined; name: string }) => (r.index !== undefined ? `${r.index} /* ${r.name} */` : JSON.stringify(r.name));
  const base = json.nodes?.length;
  const indexOf = (i: number) => (base !== undefined ? base + i : undefined);
  const lines: string[] = ["{"];
  if (!json.extensionsUsed?.includes("VRMC_node_constraint")) lines.push(`  "extensionsUsed": [ …, "VRMC_node_constraint" ],`);
  lines.push(`  "nodes": [`, "    …,");
  // parents: one children line per parent
  const byParent = new Map<string, { parent: ExcerptNode["parent"]; added: string[] }>();
  nodes.forEach((n, i) => {
    const key = `${n.parent.index ?? n.parent.name}`;
    const e = byParent.get(key) ?? { parent: n.parent, added: [] };
    e.added.push(String(indexOf(i) ?? JSON.stringify(n.name)));
    byParent.set(key, e);
  });
  for (const { parent, added } of byParent.values()) {
    const at = parent.index !== undefined ? `/* ${parent.index}: ${parent.name} */` : `/* ${parent.name} */`;
    lines.push(`    ${at} { …, "children": [ …, ${added.join(", ")} ] },`);
  }
  nodes.forEach((n, i) => {
    const at = indexOf(i) !== undefined ? `/* ${indexOf(i)} (追加) */ ` : "/* 追加 */ ";
    lines.push(
      `    ${at}{`,
      `      "name": ${JSON.stringify(n.name)},`,
      `      "translation": ${vec(n.translation)},`,
      `      "rotation": ${vec(n.rotation)},`,
      `      "extensions": {`,
      `        "VRMC_node_constraint": {`,
      `          "specVersion": "1.0",`,
      `          "constraint": { "roll": { "source": ${ref(n.source)}, "rollAxis": "X", "weight": 1 } }`,
      `        }`,
      `      }`,
      `    }${i + 1 < nodes.length ? "," : ""}`,
    );
  });
  lines.push("  ],");
  // skins whose joints include a parent (LowerArm): the helpers become joints too
  const skins: string[] = [];
  (json.skins ?? []).forEach((skin, si) => {
    const added = nodes.map((n, i) => (n.parent.index !== undefined && skin.joints?.includes(n.parent.index) ? indexOf(i) : undefined)).filter((x) => x !== undefined);
    if (added.length) skins.push(`    /* ${si} */ { …, "joints": [ …, ${added.join(", ")} ] }`);
  });
  if (skins.length) lines.push(`  "skins": [`, "    …,", skins.join(",\n"), "  ],");
  lines.push(`  "meshes": "…（前腕の頂点の JOINTS_0 / WEIGHTS_0 を書き換え）"`, "}");
  return lines.join("\n");
}

/**
 * Move part of the LowerArm skin weight to the helper bones. For a vertex at t ∈ [0, 1] along
 * elbow -> wrist (bind pose), weight w on LowerArm becomes w(1 - t) on LowerArm and w·t on the helper.
 * Skeletons that contain a LowerArm get the helper appended (inverse bind matrix derived from the
 * LowerArm's). Returns the number of changed vertices per helper name.
 */
export function reweightSkins(
  root: THREE.Object3D,
  helpers: ReadonlyMap<THREE.Object3D, HelperDef>,
): Map<string, number> {
  const counts = new Map<string, number>();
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
      for (const r of entry.ramps) {
        const d = r.wrist.clone().sub(r.elbow);
        const dd = d.lengthSq();
        if (dd < 1e-12) continue;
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
          p.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix);
          const t = Math.min(1, Math.max(0, p.sub(r.elbow).dot(d) / dd));
          const share = w[k]! * t;
          if (share < 1e-4) continue;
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
        counts.set(r.name, (counts.get(r.name) ?? 0) + n);
      }
      skinIndex.needsUpdate = true;
      skinWeight.needsUpdate = true;
    }
    if (mesh.skeleton !== entry.skeleton) mesh.bind(entry.skeleton, mesh.bindMatrix);
  }
  return counts;
}
