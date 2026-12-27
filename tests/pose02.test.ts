import { describe, expect, it } from "vitest";
import { defaultProfile as P, isInSubtree, lowerarmTwistProfile, partBones } from "../src/muscles";
import { mergePose, parsePoseJson, parsePoseText, serializePoseJson, serializePoseText, type FullPose, type Pose } from "../src/pose";
import { boxmanBody, boxmanParams, createBoxman } from "../src/vrm/boxman";

const json = (o: object) => parsePoseJson(JSON.stringify({ format: "synkai.humanoidPose", ...o }));

describe("parts", () => {
  it.each([P, lowerarmTwistProfile])("subtrees match the box man's skeleton ($id)", (profile) => {
    const man = createBoxman(profile);
    const bones = profile.bones.map((b) => b.bone);
    for (const root of ["hips", ...bones]) {
      const node = man.getBoneNode(root)!;
      const inTree = bones.filter((b) => {
        for (let n: typeof node.parent = man.getBoneNode(b)!; n; n = n.parent) if (n === node) return true;
        return false;
      });
      expect(bones.filter((b) => isInSubtree(b, root))).toEqual(inTree);
    }
    man.dispose();
  });

  it("legs are both legs from the hip joint; a hand is its 15 finger bones, without the wrist", () => {
    expect(partBones(P, "legs").sort()).toEqual(["left", "right"].flatMap((s) => ["Foot", "LowerLeg", "Toes", "UpperLeg"].map((b) => s + b)));
    expect(partBones(P, "leftHand")).toHaveLength(15);
    expect(partBones(P, "leftHand")).not.toContain("leftHand");
  });
});

describe("sections left out", () => {
  it("0.1: root and muscles default; 0.2: unchanged", () => {
    expect(json({ version: "0.1" }).pose).toEqual({ profile: P.id, root: {}, muscles: {} });
    expect(json({}).pose).toEqual({ profile: P.id, root: {}, muscles: {} });
    expect(json({ version: "0.2" }).pose).toEqual({ profile: P.id });
    expect(parsePoseText("").pose).toEqual({ profile: P.id, root: {}, muscles: {} });
    expect(parsePoseText("lookAt yaw=10").pose).toEqual({ profile: P.id, lookAt: { yaw: 10, pitch: 0 } });
    expect(parsePoseText("lookAt yaw=10\nmuscles").pose.muscles).toEqual({});
  });

  it("warns about 0.2 properties in a 0.1 document and still reads them", () => {
    const r = json({ version: "0.1", parts: ["leftHand"] });
    expect(r.pose).toEqual({ profile: P.id, parts: ["leftHand"] });
    expect(r.diagnostics).toMatchObject([{ severity: "warning" }]);
  });
});

describe("text", () => {
  it("reads the 0.2 lines", () => {
    const r = parsePoseText(
      ["body height=1.58 heads=6", "@parts leftHand", "leftIndexProximal curl=60", "expression happy=0.6 custom.BrowDownLeft=0.3", "lookAt yaw=15 pitch=-5"].join("\n"),
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.pose).toEqual({
      profile: P.id,
      body: { height: 1.58, heads: 6 },
      parts: ["leftHand"],
      muscles: { "leftIndexProximal.curl": 60 },
      expressions: { preset: { happy: 0.6 }, custom: { BrowDownLeft: 0.3 } },
      lookAt: { yaw: 15, pitch: -5 },
    });
  });

  it("reports errors with line numbers", () => {
    const r = parsePoseText(
      ["leftHand flexion=10", "both.IndexProximal curl=20", "@parts leftHand foo", "expression hapy=1 happy=0.5", "lookAt roll=1", "body heads=0", "expression custom.%zz=1", "lookAt"].join("\n"),
    );
    expect(r.pose.muscles).toEqual({ "leftIndexProximal.curl": 20 });
    expect(r.pose.expressions).toEqual({ preset: { happy: 0.5 } });
    expect(r.diagnostics.every((d) => d.severity === "error")).toBe(true);
    expect(r.diagnostics.map((d) => d.line).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("clamps weights and angles with a warning", () => {
    const r = parsePoseText("expression happy=2\nlookAt pitch=-100");
    expect(r.pose).toMatchObject({ expressions: { preset: { happy: 1 } }, lookAt: { yaw: 0, pitch: -90 } });
    expect(r.diagnostics.map((d) => [d.severity, d.line])).toEqual([["warning", 1], ["warning", 2]]);
  });
});

describe("round trip", () => {
  const profile = P.id;
  const POSES: Pose[] = [
    { profile, root: {} },
    { profile, root: {}, muscles: {}, lookAt: { yaw: 1, pitch: 2 } },
    { profile, root: { position: [0, 1, 0] }, lookAt: { yaw: 1, pitch: 2 } },
    { profile, root: { position: [0, 1, 0] } },
    { profile, parts: ["leftHand"] },
    { profile, parts: ["legs", "leftHand"], root: { position: [1, 2, 3] }, muscles: {} },
    { profile, parts: ["rightHand"], muscles: { "rightIndexProximal.curl": 30 } },
    { profile, expressions: {} },
    { profile, expressions: { preset: { aa: 0.5 }, custom: { "眉 上げ=100%#": 1, "custom.x": 0.5 } } },
    { profile, body: { height: 1.6 }, muscles: { "head.rotation": 5 } },
  ];
  it.each(POSES.map((p) => [JSON.stringify(p), p] as const))("%s", (_, p) => {
    expect(parsePoseText(serializePoseText(p))).toEqual({ pose: p, diagnostics: [] });
    expect(parsePoseJson(serializePoseJson(p))).toEqual({ pose: p, diagnostics: [] });
  });
});

describe("mergePose", () => {
  const base: FullPose = {
    profile: P.id,
    root: { position: [0, 1, 0] },
    muscles: { "head.rotation": 15, "leftHand.flexion": 20, "leftIndexProximal.curl": 60, "rightIndexProximal.curl": 60 },
  };
  it("overwrites the subtrees of the parts and keeps the rest", () => {
    const hand: Pose = { profile: P.id, parts: ["leftHand"], muscles: { "leftThumbDistal.curl": 10 } };
    expect(mergePose(base, hand)).toEqual({
      ...base,
      muscles: { "head.rotation": 15, "leftHand.flexion": 20, "rightIndexProximal.curl": 60, "leftThumbDistal.curl": 10 },
    });
    const sit: Pose = { profile: P.id, parts: ["legs"], muscles: { "leftUpperLeg.flexion": 90 } };
    expect(mergePose(base, sit)).toEqual({ ...base, muscles: { ...base.muscles, "leftUpperLeg.flexion": 90 } });
  });
  it("the later pose wins on the same part", () => {
    const legs = (muscles: Record<string, number>): Pose => ({ profile: P.id, parts: ["legs"], muscles });
    const out = mergePose(mergePose(base, legs({ "leftUpperLeg.flexion": 90 })), legs({ "leftLowerLeg.flexion": 30 }));
    expect(out.muscles).toEqual({ ...base.muscles, "leftLowerLeg.flexion": 30 });
  });
  it("sections left out stay; root {} is the default root; muscles {} is the T-Pose", () => {
    expect(mergePose(base, { profile: P.id, lookAt: { yaw: 1, pitch: 0 } })).toEqual({ ...base, lookAt: { yaw: 1, pitch: 0 } });
    expect(mergePose(base, { profile: P.id, root: {}, muscles: {} })).toEqual({ profile: P.id, muscles: {} });
  });
});

describe("box man shape <-> body", () => {
  it("leaves out what follows from the height and the heads, and reads back the same shape", () => {
    expect(boxmanBody(boxmanParams())).toEqual({ height: 1.58, heads: 6 });
    const p = boxmanParams({ height: 1.7123456, heads: 7, armLength: 0.6 });
    expect(boxmanBody(p)).toEqual({ height: 1.7123, heads: 7, armLength: 0.6 });
    const back = boxmanParams(boxmanBody(p));
    for (const k of Object.keys(p) as Array<keyof typeof p>) expect(back[k]).toBeCloseTo(p[k], 3);
  });
});
