// VRMA (VRMC_vrm_animation 1.0) writer for a single pose. Pure: no three.js dependency.
import type { Quat, Vec3 } from "../muscles/math";

export interface VrmaBone {
  /** VRM humanoid bone name. */
  bone: string;
  /** Parent humanoid bone, null for hips. Parents must come before children. */
  parent: string | null;
  /** Rest translation relative to the parent (T-Pose, +Z forward, meters). Rest rotation is identity. */
  translation: Vec3;
}

export interface VrmaPose {
  /** Local rotation per bone (normalized: identity = T-Pose). Missing bones: identity. */
  rotations: ReadonlyMap<string, Quat>;
  /** hips translation (relative to the scene origin). */
  hipsTranslation: Vec3;
}

const FLOAT = 5126;

/** Build a .vrma (GLB) with one keyframe at t = 0. */
export function buildVrma(skeleton: readonly VrmaBone[], pose: VrmaPose): ArrayBuffer {
  if (skeleton[0]?.bone !== "hips" || skeleton[0].parent !== null) throw new Error("VRMA skeleton must start with hips");
  const bin: number[] = []; // float32 values
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const addFloats = (values: readonly number[], type: "SCALAR" | "VEC3" | "VEC4", minMax = false): number => {
    const byteOffset = bin.length * 4;
    bin.push(...values);
    bufferViews.push({ buffer: 0, byteOffset, byteLength: values.length * 4 });
    const acc: Record<string, unknown> = { bufferView: bufferViews.length - 1, componentType: FLOAT, count: 1, type };
    if (minMax) Object.assign(acc, { min: [...values], max: [...values] });
    accessors.push(acc);
    return accessors.length - 1;
  };

  const index = new Map<string, number>();
  const nodes: Array<Record<string, unknown>> = [];
  for (const b of skeleton) {
    if (index.has(b.bone)) throw new Error(`duplicate bone ${b.bone}`);
    if (b.parent !== null && !index.has(b.parent)) throw new Error(`parent ${b.parent} of ${b.bone} must come first`);
    index.set(b.bone, nodes.length);
    nodes.push({ name: b.bone, translation: [...b.translation] });
    if (b.parent !== null) {
      const p = nodes[index.get(b.parent)!]!;
      ((p.children ??= []) as number[]).push(index.get(b.bone)!);
    }
  }

  const input = addFloats([0], "SCALAR", true);
  const samplers: object[] = [];
  const channels: object[] = [];
  const channel = (node: number, path: "rotation" | "translation", output: number) => {
    samplers.push({ input, output, interpolation: "LINEAR" });
    channels.push({ sampler: samplers.length - 1, target: { node, path } });
  };
  channel(0, "translation", addFloats([...pose.hipsTranslation], "VEC3"));
  for (const b of skeleton) {
    const q = pose.rotations.get(b.bone) ?? [0, 0, 0, 1];
    channel(index.get(b.bone)!, "rotation", addFloats([...q], "VEC4"));
  }

  const humanBones: Record<string, { node: number }> = {};
  for (const [bone, i] of index) humanBones[bone] = { node: i };

  const binBytes = new Uint8Array(new Float32Array(bin).buffer);
  const json = {
    asset: { version: "2.0", generator: "SYNKAI_humanoid_muscles demo" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    animations: [{ name: "pose", samplers, channels }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBytes.byteLength }],
    extensionsUsed: ["VRMC_vrm_animation"],
    extensions: { VRMC_vrm_animation: { specVersion: "1.0", humanoid: { humanBones } } },
  };
  return packGlb(json, binBytes);
}

function pad4(bytes: Uint8Array, fill: number): Uint8Array {
  const n = (4 - (bytes.byteLength % 4)) % 4;
  if (n === 0) return bytes;
  const out = new Uint8Array(bytes.byteLength + n).fill(fill);
  out.set(bytes);
  return out;
}

export function packGlb(json: object, bin: Uint8Array): ArrayBuffer {
  const jsonBytes = pad4(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binBytes = pad4(bin, 0);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + binBytes.byteLength;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  u8.set(jsonBytes, 20);
  const o = 20 + jsonBytes.byteLength;
  dv.setUint32(o, binBytes.byteLength, true);
  dv.setUint32(o + 4, 0x004e4942, true); // "BIN\0"
  u8.set(binBytes, o + 8);
  return out;
}

/** Read back a GLB (for tests / debugging). */
export function unpackGlb(buf: ArrayBuffer): { json: any; bin: Uint8Array } {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const o = 20 + jsonLen;
  const binLen = dv.getUint32(o, true);
  return { json, bin: new Uint8Array(buf, o + 8, binLen) };
}
