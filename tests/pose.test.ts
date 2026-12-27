import { describe, expect, it } from "vitest";
import { applyOverrides, defaultProfile as P } from "../src/muscles";
import {
  defaultContext,
  parsePoseJson,
  parsePoseText,
  serializePoseJson,
  serializePoseText,
  type Pose,
  type PoseContext,
} from "../src/pose";

const SPEC_TEXT = `@profile synkai.default/0.1
root pos=0,0.92,0
leftUpperArm abduction=-70
rightUpperArm abduction=-70
leftLowerArm flexion=30
head rotation=15
# コメント
`;

const SPEC_JSON = `{
  "format": "synkai.humanoidPose",
  "version": "0.1",
  "profile": "synkai.default/0.1",
  "root": { "position": [0, 0.92, 0], "rotation": [0, 0, 0, 1] },
  "muscles": {
    "leftUpperArm.abduction": -70,
    "rightUpperArm.abduction": -70,
    "leftLowerArm.flexion": 30,
    "head.rotation": 15
  }
}`;

const SPEC_MUSCLES = {
  "leftUpperArm.abduction": -70,
  "rightUpperArm.abduction": -70,
  "leftLowerArm.flexion": 30,
  "head.rotation": 15,
};

describe("text notation", () => {
  it("parses the spec example", () => {
    const { pose, diagnostics } = parsePoseText(SPEC_TEXT);
    expect(diagnostics).toEqual([]);
    expect(pose.muscles).toEqual(SPEC_MUSCLES);
    expect(pose.root).toEqual({ position: [0, 0.92, 0] });
  });

  it("allows omitting @profile and expands both.", () => {
    const { pose, diagnostics } = parsePoseText("both.UpperArm abduction=-70 flexion=10\n");
    expect(diagnostics).toEqual([]);
    expect(pose.muscles).toEqual({
      "leftUpperArm.abduction": -70,
      "leftUpperArm.flexion": 10,
      "rightUpperArm.abduction": -70,
      "rightUpperArm.flexion": 10,
    });
  });

  it("reports errors with line numbers and still reads other lines", () => {
    const src = [
      "leftUpperArm abduction=-70", // 1 ok
      "leftUpperArmm abduction=10", // 2 unknown bone
      "leftLowerArm bend=10 flexion=20", // 3 unknown muscle, flexion still read
      "head rotation=abc", // 4 bad number
      "neck flexion", // 5 syntax
      "both.spine flexion=10", // 6 no left/right spine
      "root pos=1,2", // 7 bad pos
      "@fps 30", // 8 unknown directive
      "  # only comment", // 9
      "chest flexion=5 # trailing comment", // 10 ok
    ].join("\n");
    const { pose, diagnostics } = parsePoseText(src);
    expect(pose.muscles).toEqual({ "leftUpperArm.abduction": -70, "leftLowerArm.flexion": 20, "chest.flexion": 5 });
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.line)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it("clamps out-of-range values with a warning", () => {
    const { pose, diagnostics } = parsePoseText("leftLowerArm flexion=-10\nleftUpperArm abduction=200\n");
    expect(pose.muscles).toEqual({ "leftLowerArm.flexion": 0, "leftUpperArm.abduction": 90 });
    expect(diagnostics.map((d) => [d.severity, d.line])).toEqual([
      ["warning", 1],
      ["warning", 2],
    ]);
  });

  it("rejects an unknown profile id", () => {
    const { diagnostics } = parsePoseText("@profile other/1.0\n");
    expect(diagnostics).toMatchObject([{ severity: "error", line: 1 }]);
  });

  it("serializes in profile order, omitting zeros", () => {
    const pose: Pose = {
      profile: P.id,
      root: { position: [0, 0.92, 0] },
      muscles: {
        "head.rotation": 15,
        "rightUpperArm.abduction": -70,
        "leftLowerArm.flexion": 30,
        "leftUpperArm.twist": 5,
        "leftUpperArm.abduction": -70,
        "spine.flexion": 0,
      },
    };
    expect(serializePoseText(pose)).toBe(
      [
        "@profile synkai.default/0.1",
        "root pos=0,0.92,0",
        "head rotation=15",
        "leftUpperArm abduction=-70 twist=5",
        "rightUpperArm abduction=-70",
        "leftLowerArm flexion=30",
        "",
      ].join("\n"),
    );
  });
});

describe("JSON notation", () => {
  it("parses the spec example", () => {
    const { pose, diagnostics } = parsePoseJson(SPEC_JSON);
    expect(diagnostics).toEqual([]);
    expect(pose.muscles).toEqual(SPEC_MUSCLES);
    expect(pose.root).toEqual({ position: [0, 0.92, 0], rotation: [0, 0, 0, 1] });
  });

  it("reports a syntax error with a line number", () => {
    const { diagnostics } = parsePoseJson('{\n  "muscles": {\n    "head.rotation": 15,\n  }\n}');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.severity).toBe("error");
    expect(diagnostics[0]!.line).toBeGreaterThanOrEqual(3);
  });

  it("reports unknown muscles with line numbers and reads the rest", () => {
    const src = '{\n  "muscles": {\n    "head.rotation": 15,\n    "head.nod": 3,\n    "neck.flexion": 999\n  }\n}';
    const { pose, diagnostics } = parsePoseJson(src);
    expect(pose.muscles).toEqual({ "head.rotation": 15, "neck.flexion": 40 });
    expect(diagnostics.map((d) => [d.severity, d.line])).toEqual([
      ["warning", undefined], // missing "format": no line to point at
      ["error", 4],
      ["warning", 5],
    ]);
  });

  it("normalizes a non-unit root rotation with a warning", () => {
    const { pose, diagnostics } = parsePoseJson('{"format":"synkai.humanoidPose","root":{"rotation":[0,0,0,2]}}');
    expect(pose.root?.rotation).toEqual([0, 0, 0, 1]);
    expect(diagnostics).toMatchObject([{ severity: "warning" }]);
  });

  it("serializes in profile order, omitting zeros", () => {
    const pose: Pose = { profile: P.id, muscles: { "rightUpperArm.abduction": -70, "head.rotation": 15, "neck.flexion": 0 } };
    const json = serializePoseJson(pose);
    expect(Object.keys(JSON.parse(json).muscles)).toEqual(["head.rotation", "rightUpperArm.abduction"]);
    expect(json).not.toContain("root");
  });
});

describe("model context", () => {
  it("treats disabled muscles and missing bones as 0° with a warning", () => {
    const e = applyOverrides(P, { disabled: ["leftToes.flexion"] });
    const ctx: PoseContext = { profile: P, limits: e.limits };
    const { pose, diagnostics } = parsePoseText("leftToes flexion=10\nrightToes flexion=10\n", ctx);
    expect(pose.muscles).toEqual({ "rightToes.flexion": 10 });
    expect(diagnostics).toMatchObject([{ severity: "warning", line: 1 }]);
  });

  it("uses model-specific limits for clamping", () => {
    const e = applyOverrides(P, { limits: { "leftUpperArm.abduction": { min: -75, max: 90 } } });
    const { pose } = parsePoseText("leftUpperArm abduction=-80\n", { profile: P, limits: e.limits });
    expect(pose.muscles?.["leftUpperArm.abduction"]).toBe(-75);
  });
});

describe("text <-> JSON round trip", () => {
  let s = 7;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32);
  const ctx = defaultContext();

  it("keeps values unchanged", () => {
    for (let iter = 0; iter < 50; iter++) {
      const muscles: Record<string, number> = {};
      for (const m of P.muscleMap.values()) {
        const r = rand();
        if (r < 0.3) continue; // leave some at 0°
        muscles[m.name] = m.minDeg + (m.maxDeg - m.minDeg) * rand();
      }
      const pose: Pose = {
        profile: P.id,
        root: { position: [rand(), 0.9 + rand(), -rand()], rotation: [0, Math.sin(0.3), 0, Math.cos(0.3)] },
        muscles,
      };
      const viaText = parsePoseText(serializePoseText(pose, ctx), ctx);
      expect(viaText.diagnostics).toEqual([]);
      const viaJson = parsePoseJson(serializePoseJson(viaText.pose, ctx), ctx);
      expect(viaJson.diagnostics).toEqual([]);
      const back = parsePoseText(serializePoseText(viaJson.pose, ctx), ctx);

      const nonZero = Object.fromEntries(Object.entries(muscles).filter(([, v]) => v !== 0));
      expect(viaText.pose.muscles).toEqual(nonZero);
      expect(viaJson.pose.muscles).toEqual(nonZero);
      expect(back.pose.muscles).toEqual(nonZero);
      expect(back.pose.root).toEqual(pose.root);
      expect(serializePoseText(back.pose)).toBe(serializePoseText(pose));
    }
  });
});
