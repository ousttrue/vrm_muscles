import { describe, expect, it } from "vitest";
import { copySide, defaultProfile as P, lowerarmTwistProfile as T, thumb3dofProfile as T3 } from "../src/muscles";
import { cutParts, defaultContext, mirrorPose, parsePoseDocument, serializePoseJson, serializePoseText, type FullPose } from "../src/pose";
import { addNormalized, curlMuscles, FINGERS, spreadMuscle } from "../src/ik/fingers";
import { boxmanParamsFromBody } from "../src/vrm/boxman";

const ctx = defaultContext();
const pose: FullPose = {
  profile: P.id,
  root: { position: [0.1, 0.9, 0.2], rotation: [0, 0.6, 0, 0.8] },
  muscles: { "head.rotation": 15, "neck.flexion": 5, "leftUpperArm.abduction": -70, "leftIndexProximal.curl": 60, "rightUpperLeg.flexion": 30 },
  lookAt: { yaw: 10, pitch: 5 },
  expressions: { preset: { happy: 0.5, blinkLeft: 1 } },
};

describe("pose documents", () => {
  it("reads either notation, with a BOM too", () => {
    for (const text of [serializePoseText(pose), serializePoseJson(pose), "\uFEFF" + serializePoseText(pose), "\uFEFF" + serializePoseJson(pose)]) {
      expect(parsePoseDocument(text, ctx)).toEqual({ pose, diagnostics: [] });
    }
  });

  it("converts between the profiles: the forearm twist moves to the bone that has it", () => {
    const twisted: FullPose = { profile: T.id, muscles: { "leftLowerArm.flexion": 30, "leftLowerArmTwist.twist": 60, "head.rotation": 5 } };
    const plain: FullPose = { profile: P.id, muscles: { "leftLowerArm.flexion": 30, "leftLowerArm.twist": 60, "head.rotation": 5 } };
    for (const write of [serializePoseText, serializePoseJson]) {
      expect(parsePoseDocument(write(twisted, defaultContext(T)), ctx)).toMatchObject({ pose: plain, diagnostics: [] });
      expect(parsePoseDocument(write(plain, ctx), defaultContext(T))).toMatchObject({ pose: twisted, diagnostics: [] });
      expect(parsePoseDocument(write(plain, ctx), defaultContext(T3))).toMatchObject({ pose: { ...plain, profile: T3.id }, diagnostics: [] });
    }
    // the model's own limits, with the line; what has no counterpart is said
    const r = parsePoseDocument(`@profile ${T.id}\nleftLowerArmTwist twist=80`, { profile: P, limits: new Map([...ctx.limits, ["leftLowerArm.twist", { minDeg: -50, maxDeg: 50 }]]) });
    expect(r.pose.muscles).toEqual({ "leftLowerArm.twist": 50 });
    expect(r.diagnostics).toMatchObject([{ severity: "warning", line: 2 }]);
    const t = parsePoseDocument(`@profile ${T3.id}\nleftThumbMetacarpal twist=20 curl=10`, ctx);
    expect(t.pose.muscles).toEqual({ "leftThumbMetacarpal.curl": 10 });
    expect(t.diagnostics).toMatchObject([{ severity: "warning" }]);
    expect(parsePoseDocument("@profile other/1.0\n", ctx).diagnostics).toMatchObject([{ severity: "error", line: 1 }]);
  });

  it("mirrors, and twice is the same pose", () => {
    const m = mirrorPose(pose, P);
    expect(m.muscles).toEqual({ "head.rotation": -15, "neck.flexion": 5, "rightUpperArm.abduction": -70, "rightIndexProximal.curl": 60, "leftUpperLeg.flexion": 30 });
    expect(m.root).toEqual({ position: [-0.1, 0.9, 0.2], rotation: [0, -0.6, 0, 0.8] });
    expect(m.lookAt).toEqual({ yaw: -10, pitch: 5 });
    expect(m.expressions?.preset).toEqual({ happy: 0.5, blinkRight: 1 });
    expect(mirrorPose(m, P)).toEqual(pose);
  });

  it("copies one side to the other: what the other side had is gone", () => {
    expect(copySide(pose.muscles, "left")).toEqual({
      "head.rotation": 15, "neck.flexion": 5, "leftUpperArm.abduction": -70, "leftIndexProximal.curl": 60, "rightUpperArm.abduction": -70, "rightIndexProximal.curl": 60,
    });
  });

  it("cuts out parts as a partial pose", () => {
    const hand = cutParts(pose, ["leftHand"]);
    expect(hand).toEqual({ profile: P.id, parts: ["leftHand"], muscles: { "leftIndexProximal.curl": 60 } });
    expect(parsePoseDocument(serializePoseText(hand), ctx)).toEqual({ pose: hand, diagnostics: [] });
    const empty = cutParts(pose, ["rightHand"]); // "all 0°", not "unchanged"
    expect(parsePoseDocument(serializePoseText(empty), ctx).pose.muscles).toEqual({});
  });
});

describe("fingers by one handle", () => {
  it("names muscles of the profile", () => {
    for (const side of ["left", "right"] as const) for (const f of FINGERS) for (const n of [...curlMuscles(side, f), spreadMuscle(side, f)]) expect(P.muscleMap.has(n), n).toBe(true);
  });
  it("moves the joints by the same share of their range, and stops at the limits", () => {
    const index = curlMuscles("left", "Index");
    expect(addNormalized({ "head.rotation": 5 }, index, 0.5, ctx.limits)).toEqual({ "head.rotation": 5, "leftIndexProximal.curl": 45, "leftIndexIntermediate.curl": 55, "leftIndexDistal.curl": 45 });
    expect(addNormalized({}, index, 9, ctx.limits)).toEqual({ "leftIndexProximal.curl": 90, "leftIndexIntermediate.curl": 110, "leftIndexDistal.curl": 90 });
    expect(addNormalized({ "leftIndexProximal.curl": 45 }, index, -0.5, ctx.limits)).toEqual({ "leftIndexIntermediate.curl": -5, "leftIndexDistal.curl": -10 });
  });
});

it("a height out of range is clamped before the widths follow from it", () => {
  const r = boxmanParamsFromBody({ height: 9 });
  expect(r.clamped).toEqual(["height"]);
  expect(r.params).toEqual(boxmanParamsFromBody({ height: 2.5 }).params);
});
