import { describe, expect, it } from "vitest";
import { boneRotation, defaultProfile as P, quatApproxEqual, type Quat } from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { exportVrma, vrmaSkeleton } from "../src/vrm/model";
import { unpackGlb } from "../src/vrm/vrma";

describe("VRMA export", () => {
  const m = createBoxman(P);
  const values = { "leftUpperArm.abduction": -70, "rightLowerLeg.flexion": 45, "head.rotation": 20 };
  const root = { position: [0.1, 0.8, -0.2] as const, rotation: [0, Math.sin(0.25), 0, Math.cos(0.25)] as const };
  const { json, bin } = unpackGlb(exportVrma(m, values, { position: [...root.position], rotation: [...root.rotation] }));
  const f32 = new Float32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4);
  const read = (accessor: number) => {
    const acc = json.accessors[accessor];
    const view = json.bufferViews[acc.bufferView];
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[acc.type as "SCALAR"]!;
    return Array.from(f32.subarray(view.byteOffset / 4, view.byteOffset / 4 + n));
  };
  const channelValue = (bone: string, path: string) => {
    const node = json.extensions.VRMC_vrm_animation.humanoid.humanBones[bone].node;
    const ch = json.animations[0].channels.find((c: any) => c.target.node === node && c.target.path === path);
    return read(json.animations[0].samplers[ch.sampler].output);
  };

  it("declares VRMC_vrm_animation 1.0 with every humanoid bone", () => {
    expect(json.extensionsUsed).toContain("VRMC_vrm_animation");
    const ext = json.extensions.VRMC_vrm_animation;
    expect(ext.specVersion).toBe("1.0");
    expect(Object.keys(ext.humanoid.humanBones).sort()).toEqual(["hips", ...P.bones.map((b) => b.bone)].sort());
  });

  it("keeps the rest skeleton: identity rotations, translations relative to the parent", () => {
    const sk = vrmaSkeleton(m);
    expect(sk[0]!.bone).toBe("hips");
    for (const b of sk) {
      const node = json.nodes[json.extensions.VRMC_vrm_animation.humanoid.humanBones[b.bone].node];
      expect(node.rotation).toBeUndefined();
      expect(node.translation).toEqual([...b.translation]);
    }
    const shoulder = sk.find((b) => b.bone === "leftShoulder")!;
    expect(shoulder.parent).toBe("upperChest");
  });

  it("stores the composed bone rotations and the root", () => {
    for (const bone of ["leftUpperArm", "rightLowerLeg", "head", "spine"]) {
      const q = channelValue(bone, "rotation") as unknown as Quat;
      expect(quatApproxEqual(q, boneRotation(P.boneMap.get(bone)!, values), 1e-6), bone).toBe(true);
    }
    expect(channelValue("hips", "translation").map((v) => +v.toFixed(5))).toEqual([...root.position]);
    expect(quatApproxEqual(channelValue("hips", "rotation") as unknown as Quat, root.rotation, 1e-6)).toBe(true);
  });

  it("is a valid GLB with 4-byte aligned chunks", () => {
    const buf = exportVrma(m, {});
    const dv = new DataView(buf);
    expect(dv.getUint32(8, true)).toBe(buf.byteLength);
    expect(dv.getUint32(12, true) % 4).toBe(0);
  });
});
