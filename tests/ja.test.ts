import { describe, expect, it } from "vitest";
import { defaultProfile, lowerarmTwistProfile, thumb3dofProfile } from "../src/muscles";
import { boneEn, boneJa, boneLabel, muscleJa } from "../src/ui/ja";

describe("Japanese names", () => {
  for (const p of [defaultProfile, lowerarmTwistProfile, thumb3dofProfile]) {
    it(`covers every bone and muscle of ${p.id}`, () => {
      for (const b of p.bones) expect(boneJa(b.bone), b.bone).toBeTruthy();
      for (const name of p.muscleNames) expect(muscleJa(name), name).toBeTruthy();
    });
  }

  it("names bones with and without the side", () => {
    expect(boneJa("leftLowerArm")).toBe("左前腕骨（肘）");
    expect(boneJa("rightLowerArm", { withSide: false })).toBe("前腕骨（肘）");
    expect(boneJa("rightLowerArm", { withSide: false, withCommon: false })).toBe("前腕骨");
    expect(boneJa("leftIndexIntermediate", { withSide: false, withCommon: false })).toBe("人差し指 中節骨");
    expect(boneJa("leftIndexIntermediate")).toBe("左人差し指 中節骨（第二関節）");
    expect(boneJa("leftThumbProximal")).toBe("左親指 基節骨（第二関節）");
    expect(boneJa("head")).toBe("頭蓋骨（頭）");
    expect(boneJa("leftFoo")).toBeUndefined();
  });

  it("names the forearm bones ulna / radius when the profile has a LowerArmTwist bone", () => {
    const profile = lowerarmTwistProfile;
    expect(boneJa("leftLowerArm", { profile })).toBe("左尺骨（肘）");
    expect(boneJa("rightLowerArmTwist", { profile })).toBe("右橈骨（前腕のひねり）");
    expect(boneJa("leftLowerArm", { profile: defaultProfile })).toBe("左前腕骨（肘）");
    expect(boneLabel("leftLowerArm", profile)).toBe("leftLowerArm (elbow) 左尺骨（肘）");
  });

  it("adds a plain English word only where the VRM name is not obvious", () => {
    expect(boneEn("rightLowerLeg")).toBe("knee");
    expect(boneEn("neck")).toBeUndefined();
    expect(boneLabel("leftLowerLeg")).toBe("leftLowerLeg (knee) 左下腿骨（膝）");
    expect(boneLabel("neck")).toBe("neck 頸椎（首）");
    expect(boneLabel("leftFoo")).toBe("leftFoo");
  });

  it("names a muscle by the movement of its positive value, the same on both sides", () => {
    expect(muscleJa("leftUpperArm.abduction")?.term).toBe("外転");
    expect(muscleJa("rightUpperArm.abduction")).toEqual(muscleJa("leftUpperArm.abduction"));
    expect(muscleJa("leftLowerArm.twist")?.term).toBe("回内");
    expect(muscleJa("leftUpperArm.twist")?.term).toBe("内旋");
    expect(muscleJa("leftThumbDistal.curl")?.term).toBe("屈曲");
    // midline: the term says the direction of the positive value
    expect(muscleJa("spine.lateral")?.term).toBe("左側屈");
    expect(muscleJa("neck.rotation")?.term).toBe("左回旋");
    expect(muscleJa("leftUpperArm.curl")).toBeUndefined();
  });
});
