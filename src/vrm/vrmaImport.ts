// Read the first frame of a .vrma (VRMC_vrm_animation 1.0) as normalized bone rotations.
// Pure: no three.js dependency.
import { quatConjugate, quatMul, quatNormalize, quatRotate, QUAT_IDENTITY, type Quat, type Vec3 } from "../muscles/math";
import { unpackGlb } from "./vrma";

export interface VrmaFrame {
  /** Normalized local rotation per humanoid bone (identity = T-Pose, +Z forward). */
  rotations: Map<string, Quat>;
  /** hips position at the frame, in the VRMA's world (meters). Undefined: no hips translation channel. */
  hipsPosition: Vec3 | undefined;
  /** hips height of the VRMA's rest pose, for scaling to another model. */
  restHipsY: number;
  warnings: string[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** True if the buffer is a GLB that declares VRMC_vrm_animation. */
export function isVrma(buf: ArrayBuffer): boolean {
  try {
    const { json } = unpackGlb(buf);
    return !!json?.extensions?.VRMC_vrm_animation;
  } catch {
    return false;
  }
}

export function readVrmaFirstFrame(buf: ArrayBuffer): VrmaFrame {
  const { json, bin } = unpackGlb(buf);
  const ext = json.extensions?.VRMC_vrm_animation;
  if (!ext?.humanoid?.humanBones) throw new Error("not a VRMA (no VRMC_vrm_animation humanoid)");
  const warnings: string[] = [];
  const nodes: any[] = json.nodes ?? [];

  // --- accessors (float only) ---
  const readAccessor = (index: number): { values: Float32Array; n: number; count: number } => {
    const acc = json.accessors[index];
    if (acc.componentType !== 5126) throw new Error(`accessor ${index}: only float accessors are supported`);
    const n = COMPONENTS[acc.type];
    if (!n) throw new Error(`accessor ${index}: unsupported type ${acc.type}`);
    const view = json.bufferViews[acc.bufferView];
    if (view.byteStride && view.byteStride !== n * 4) throw new Error(`accessor ${index}: interleaved buffers are not supported`);
    const offset = bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const copy = new Float32Array(bin.buffer.slice(offset, offset + acc.count * n * 4));
    return { values: copy, n, count: acc.count };
  };

  // --- rest pose world transforms (rotation + position; scale is ignored) ---
  const parentOf = new Map<number, number>();
  nodes.forEach((node, i) => (node.children ?? []).forEach((c: number) => parentOf.set(c, i)));
  const local = (i: number): { r: Quat; t: Vec3 } => {
    const n = nodes[i];
    if (n.matrix) throw new Error(`node ${i}: matrix transforms are not supported`);
    return { r: (n.rotation as Quat | undefined) ?? QUAT_IDENTITY, t: (n.translation as Vec3 | undefined) ?? [0, 0, 0] };
  };
  const worldCache = new Map<number, { r: Quat; t: Vec3 }>();
  const world = (i: number | undefined): { r: Quat; t: Vec3 } => {
    if (i === undefined) return { r: QUAT_IDENTITY, t: [0, 0, 0] };
    const cached = worldCache.get(i);
    if (cached) return cached;
    const p = world(parentOf.get(i));
    const l = local(i);
    const rt = quatRotate(p.r, l.t);
    const w = { r: quatNormalize(quatMul(p.r, l.r)), t: [p.t[0] + rt[0], p.t[1] + rt[1], p.t[2] + rt[2]] as Vec3 };
    worldCache.set(i, w);
    return w;
  };

  const boneNode = new Map<string, number>();
  for (const [bone, v] of Object.entries(ext.humanoid.humanBones as Record<string, { node: number }>)) boneNode.set(bone, v.node);
  const hipsNode = boneNode.get("hips");
  if (hipsNode === undefined) throw new Error("VRMA has no hips");

  // --- first keyframe of the first animation ---
  const anim = json.animations?.[0];
  if (!anim) warnings.push("VRMA has no animation; using its rest pose");
  if ((json.animations?.length ?? 0) > 1) warnings.push(`VRMA has ${json.animations.length} animations; using the first`);
  const firstValue = (sampler: any): Float32Array => {
    const input = readAccessor(sampler.input);
    let k = 0;
    for (let i = 1; i < input.count; i++) if (input.values[i]! < input.values[k]!) k = i;
    const out = readAccessor(sampler.output);
    const stride = sampler.interpolation === "CUBICSPLINE" ? 3 : 1; // [in-tangent, value, out-tangent]
    const at = (k * stride + (stride === 3 ? 1 : 0)) * out.n;
    return out.values.slice(at, at + out.n);
  };
  const animRotation = new Map<number, Quat>();
  let hipsTranslation: Vec3 | undefined;
  for (const ch of anim?.channels ?? []) {
    const node = ch.target?.node;
    if (node === undefined) continue;
    const v = firstValue(anim.samplers[ch.sampler]);
    if (ch.target.path === "rotation") animRotation.set(node, quatNormalize([v[0]!, v[1]!, v[2]!, v[3]!]));
    else if (ch.target.path === "translation" && node === hipsNode) hipsTranslation = [v[0]!, v[1]!, v[2]!];
  }

  // --- normalized rotation: parentWorldRest * q_anim * worldRest^-1 (as three-vrm's VRMA loader) ---
  const rotations = new Map<string, Quat>();
  for (const [bone, node] of boneNode) {
    const q = animRotation.get(node) ?? local(node).r;
    const parentWorld = world(parentOf.get(node)).r;
    const restWorld = world(node).r;
    rotations.set(bone, quatNormalize(quatMul(quatMul(parentWorld, q), quatConjugate(restWorld))));
  }

  let hipsPosition: Vec3 | undefined;
  if (hipsTranslation) {
    const p = world(parentOf.get(hipsNode));
    const rt = quatRotate(p.r, hipsTranslation);
    hipsPosition = [p.t[0] + rt[0], p.t[1] + rt[1], p.t[2] + rt[2]];
  }
  return { rotations, hipsPosition, restHipsY: world(hipsNode).t[1], warnings };
}
