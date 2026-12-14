import { describe, expect, it } from "vitest";
import {
  boneRotation,
  defaultProfile as P,
  DEG2RAD,
  quatApproxEqual,
  quatConjugate,
  quatFromAxisAngleRad,
  quatMul,
  type Quat,
} from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { exportVrma, poseFromVrma } from "../src/vrm/model";
import { packGlb, unpackGlb } from "../src/vrm/vrma";
import { isVrma, readVrmaFirstFrame } from "../src/vrm/vrmaImport";

const m = createBoxman(P);
const values = {
  "leftUpperArm.abduction": -70,
  "leftUpperArm.flexion": 20,
  "leftUpperArm.twist": 10,
  "leftLowerArm.flexion": 45,
  "rightUpperLeg.flexion": 60,
  "rightLowerLeg.flexion": 80,
  "head.rotation": 15,
  "leftIndexProximal.curl": 30,
};
const root = { position: [0.1, 0.7, -0.2] as [number, number, number], rotation: [0, Math.sin(0.2), 0, Math.cos(0.2)] as Quat };

describe("VRMA import (first frame)", () => {
  it("detects VRMA files", () => {
    expect(isVrma(exportVrma(m, values))).toBe(true);
    expect(isVrma(new ArrayBuffer(16))).toBe(false);
  });

  it("round-trips an exported pose (muscles and root)", () => {
    const r = poseFromVrma(m, exportVrma(m, values, root));
    expect(r.diagnostics).toEqual([]);
    for (const [k, v] of Object.entries(values)) expect(r.muscles[k], k).toBeCloseTo(v, 2);
    expect(Object.keys(r.muscles).sort()).toEqual(Object.keys(values).sort());
    for (let i = 0; i < 3; i++) expect(r.root.position![i]).toBeCloseTo(root.position[i]!, 4);
    expect(quatApproxEqual(r.root.rotation!, root.rotation, 1e-6)).toBe(true);
  });

  it("converts a VRMA whose rest pose is not identity (parentWorldRest * q * worldRest^-1)", () => {
    const buf = exportVrma(m, values);
    const { json, bin } = unpackGlb(buf);
    const f32 = new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
    const hb = json.extensions.VRMC_vrm_animation.humanoid.humanBones;
    const R = quatFromAxisAngleRad([0, 0, 1], 30 * DEG2RAD);
    // give leftUpperArm a rest rotation R; its children's world rest also turns by R
    json.nodes[hb.leftUpperArm.node].rotation = [...R];
    const setAnim = (bone: string, q: Quat) => {
      const ch = json.animations[0].channels.find((c: any) => c.target.node === hb[bone].node && c.target.path === "rotation");
      const acc = json.accessors[json.animations[0].samplers[ch.sampler].output];
      f32.set(q, json.bufferViews[acc.bufferView].byteOffset / 4);
    };
    const n = (bone: string) => boneRotation(P.boneMap.get(bone)!, values);
    // upperArm: parentWorld = I, worldRest = R  ->  q_anim = normalized * R
    setAnim("leftUpperArm", quatMul(n("leftUpperArm"), R));
    // lowerArm: parentWorld = R, worldRest = R  ->  q_anim = R^-1 * normalized * R
    setAnim("leftLowerArm", quatMul(quatMul(quatConjugate(R), n("leftLowerArm")), R));
    const edited = packGlb(json, new Uint8Array(f32.buffer));

    const frame = readVrmaFirstFrame(edited);
    expect(quatApproxEqual(frame.rotations.get("leftUpperArm")!, n("leftUpperArm"), 1e-6)).toBe(true);
    expect(quatApproxEqual(frame.rotations.get("leftLowerArm")!, n("leftLowerArm"), 1e-6)).toBe(true);
    const r = poseFromVrma(m, edited);
    expect(r.muscles["leftUpperArm.abduction"]).toBeCloseTo(-70, 2);
    expect(r.muscles["leftLowerArm.flexion"]).toBeCloseTo(45, 2);
  });

  it("reports rotation that 2-DoF bones cannot represent, and clamps", () => {
    const buf = exportVrma(m, {});
    const { json, bin } = unpackGlb(buf);
    const f32 = new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
    const hb = json.extensions.VRMC_vrm_animation.humanoid.humanBones;
    const set = (bone: string, q: Quat) => {
      const ch = json.animations[0].channels.find((c: any) => c.target.node === hb[bone].node && c.target.path === "rotation");
      const acc = json.accessors[json.animations[0].samplers[ch.sampler].output];
      f32.set(q, json.bufferViews[acc.bufferView].byteOffset / 4);
    };
    set("leftLowerArm", quatFromAxisAngleRad([0, 0, 1], 20 * DEG2RAD)); // about Z: not a lowerArm muscle
    set("leftIndexDistal", quatFromAxisAngleRad([0, 0, -1], 120 * DEG2RAD)); // beyond max 80
    const r = poseFromVrma(m, packGlb(json, new Uint8Array(f32.buffer)));
    expect(r.diagnostics.some((d) => d.message.includes("leftLowerArm") && d.message.includes("20.0°"))).toBe(true);
    expect(r.muscles["leftIndexDistal.curl"]).toBe(80);
    expect(r.diagnostics.some((d) => d.message.includes("leftIndexDistal.curl"))).toBe(true);
  });
});
