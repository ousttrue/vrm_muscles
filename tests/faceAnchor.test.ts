// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { defaultProfile as P } from "../src/muscles";
import { createBoxman } from "../src/vrm/boxman";
import { ANCHOR_SHAPES, EXPRESSION_PRESETS, LOOK_OUTPUT_DEG, anchorEyeAngles } from "../src/vrm/boxmanFace";
import { ARKIT_BLENDSHAPES, clipName, mirrorFaceAnchor } from "../src/faceAnchor/arkit";
import { anchorLookAt, anchorToExpressions, anchorToVrm, hasArkitExpressions } from "../src/faceAnchor/convert";

const both = (name: string, v: number) => ({ [`${name}Left`]: v, [`${name}Right`]: v });

describe("ARKit's blendshapes", () => {
  it("are 52, each Left with its Right; a mirror swaps them and twice is the same", () => {
    expect(new Set(ARKIT_BLENDSHAPES).size).toBe(52);
    const w = Object.fromEntries(ARKIT_BLENDSHAPES.map((n, i) => [n, i / 100]));
    const m = mirrorFaceAnchor(w);
    expect(Object.keys(m).sort()).toEqual([...ARKIT_BLENDSHAPES].sort());
    expect(m.eyeBlinkLeft).toBe(w.eyeBlinkRight);
    expect(m.jawLeft).toBe(w.jawRight);
    expect(m.browInnerUp).toBe(w.browInnerUp);
    expect(mirrorFaceAnchor(m)).toEqual(w);
  });
});

describe("face anchor to VRM expressions (faceanchor §3)", () => {
  it("nothing from a relaxed face, noise or names that are not ARKit's", () => {
    expect(anchorToExpressions({})).toEqual({});
    expect(anchorToExpressions({ jawOpen: 0.01, _neutral: 1, eyeBlinkLeft: NaN })).toEqual({});
  });

  it("each eye by its own", () => {
    expect(anchorToExpressions({ eyeBlinkLeft: 0.7 })).toEqual({ blinkLeft: 0.7 });
    expect(anchorToExpressions({ eyeBlinkRight: 2 })).toEqual({ blinkRight: 1 });
  });

  it("shares the open jaw out among the vowels", () => {
    expect(anchorToExpressions({ jawOpen: 0.8 })).toEqual({ aa: 0.8 });
    expect(anchorToExpressions({ jawOpen: 0.8, mouthClose: 0.8 })).toEqual({});
    const o = anchorToExpressions({ jawOpen: 0.5, mouthFunnel: 0.8 });
    expect(o.oh).toBeCloseTo(0.4, 12);
    expect(o.aa).toBeCloseTo(0.1, 12);
    expect(anchorToExpressions({ mouthPucker: 0.9 })).toEqual({ ou: 0.9 });
    expect(anchorToExpressions(both("mouthStretch", 0.6)).ee).toBeCloseTo(0.6, 12);
  });

  it("emotions: a smile holds back angry and sad; surprised needs the brows and the eyes", () => {
    expect(anchorToExpressions(both("mouthSmile", 1))).toEqual({ happy: 1, ih: 0.5 });
    expect(anchorToExpressions({ ...both("mouthSmile", 1), ...both("browDown", 1), ...both("mouthFrown", 0.5) })).toEqual({ happy: 0.5, ih: 0.5 });
    expect(anchorToExpressions({ browInnerUp: 1 })).toEqual({});
    expect(anchorToExpressions({ browInnerUp: 1, ...both("eyeWide", 0.6) })).toEqual({ surprised: 0.6 });
  });

  it("lookAt: + yaw to the subject's left, + pitch up; the names of the look presets are not made", () => {
    const left = { eyeLookOutLeft: 1, eyeLookInRight: 1 };
    expect(anchorLookAt(left)).toEqual({ yaw: 30, pitch: 0 });
    expect(anchorLookAt(mirrorFaceAnchor(left)).yaw).toBe(-30);
    expect(anchorLookAt(both("eyeLookUp", 1)).pitch).toBe(25);
    expect(anchorToExpressions(left)).toEqual({});
  });

  it("a VRM with ARKit's names gets the weights as they are, without presets and eyeLook (§4)", () => {
    const w = { jawOpen: 0.8, eyeBlinkLeft: 1, eyeLookOutLeft: 1, cheekPuff: 0.5 };
    const presets = [...EXPRESSION_PRESETS];
    expect(hasArkitExpressions(presets)).toBe(false);
    expect(anchorToVrm(w, presets)).toEqual({ aa: 0.8, blinkLeft: 1 });
    expect(anchorToVrm(w, ["blinkLeft"])).toEqual({ blinkLeft: 1 });
    expect(anchorToVrm(w, [...presets, ...ARKIT_BLENDSHAPES])).toEqual({ jawOpen: 0.8, eyeBlinkLeft: 1, cheekPuff: 0.5 });
  });

  it("the expressions' names begin with a capital; the weights come by the model's own names", () => {
    const w = { jawOpen: 0.8, eyeBlinkLeft: 1, eyeLookOutLeft: 1, cheekPuff: 0.5 };
    const clips = ARKIT_BLENDSHAPES.map(clipName);
    expect(clips[0]).toBe("BrowDownLeft");
    const names = [...EXPRESSION_PRESETS, ...clips];
    expect(hasArkitExpressions(names)).toBe(true);
    expect(anchorToVrm(w, names)).toEqual({ JawOpen: 0.8, EyeBlinkLeft: 1, CheekPuff: 0.5 });
    // both spellings: the capital one, once
    expect(anchorToVrm(w, [...clips, "jawOpen"])).toEqual({ JawOpen: 0.8, EyeBlinkLeft: 1, CheekPuff: 0.5 });
  });
});

describe("box man face by a face anchor (faceanchor §2)", () => {
  const m = createBoxman(P);
  const face = m.scene.getObjectByName("Face")!.children[0] as THREE.Mesh;
  const target = (name: string) => face.geometry.morphAttributes.position![face.morphTargetDictionary![name]!]!;
  const influence = (name: string) => face.morphTargetInfluences![face.morphTargetDictionary![name]!]!;
  const pos = face.geometry.getAttribute("position");
  const eyeQ = (b: string) => m.getBoneNode(b)!.quaternion.clone();

  it("every shape moves something; Left moves the model's left (+X) only, mirrored by Right", () => {
    for (const name of ANCHOR_SHAPES) {
      const d = target(name);
      const moved: number[] = [];
      for (let i = 0; i < pos.count; i++) if (Math.hypot(d.getX(i), d.getY(i), d.getZ(i)) > 1e-9) moved.push(i);
      expect(moved.length, name).toBeGreaterThan(0);
      if (/^(eye|brow\w+(Left|Right)|mouthSmile|mouthFrown)/.test(name)) for (const i of moved) expect(Math.sign(pos.getX(i)), name).toBe(name.endsWith("Left") ? 1 : -1);
      if (!name.endsWith("Left")) continue;
      const reach = (n: string, s: number) => {
        const a = target(n);
        let max = -Infinity, up = 0;
        for (let i = 0; i < pos.count; i++) {
          max = Math.max(max, s * (pos.getX(i) + a.getX(i)));
          up += a.getY(i);
        }
        return [max, up];
      };
      const l = reach(name, 1), r = reach(name.replace(/Left$/, "Right"), -1);
      expect(l[0]!, name).toBeCloseTo(r[0]!, 6);
      expect(l[1]!, name).toBeCloseTo(r[1]!, 6);
    }
  });

  it("replaces the expressions and lookAt, and gives them back", () => {
    m.setExpression("happy", 1);
    m.setLookAt(0, 90);
    const up = eyeQ("leftEye");
    m.setFaceAnchor({ eyeBlinkLeft: 1, eyeWideLeft: 1, eyeWideRight: 0.5, jawOpen: 0.9, mouthClose: 0.4 });
    expect(influence("happy")).toBe(0);
    expect(influence("eyeBlinkLeft")).toBe(1);
    expect(influence("eyeWideLeft")).toBe(0); // the eye is closed
    expect(influence("eyeWideRight")).toBe(0.5);
    expect(influence("jawOpen")).toBeCloseTo(0.5, 12);
    expect(eyeQ("leftEye").angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6);
    // set meanwhile: kept for later
    m.setExpression("aa", 0.5);
    expect(influence("aa")).toBe(0);
    m.setFaceAnchor(undefined);
    for (const name of ANCHOR_SHAPES) expect(influence(name)).toBe(0);
    expect(influence("happy")).toBe(1);
    expect(eyeQ("leftEye").angleTo(up)).toBeCloseTo(0, 6);
    m.setExpression("happy", 0);
    expect(influence("aa")).toBe(0.5);
    m.setExpression("aa", 0);
  });

  it("each eye turns by its own weights, to the white's edge at 1", () => {
    expect(anchorEyeAngles(1, { eyeLookOutLeft: 1 }).yaw).toBeCloseTo(LOOK_OUTPUT_DEG.horizontal, 12);
    expect(anchorEyeAngles(-1, { eyeLookInRight: 1 }).yaw).toBeCloseTo(LOOK_OUTPUT_DEG.horizontal, 12);
    m.setFaceAnchor({ eyeLookInLeft: 1, eyeLookInRight: 1 }); // cross-eyed
    const z = (b: string) => new THREE.Vector3(0, 0, 1).applyQuaternion(eyeQ(b));
    expect(z("leftEye").x).toBeLessThan(0);
    expect(z("rightEye").x).toBeGreaterThan(0);
    m.setFaceAnchor(undefined);
  });
});
