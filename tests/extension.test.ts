import { describe, expect, it } from "vitest";
import { applyOverrides, defaultProfile as P } from "../src/muscles";
import { readMuscleExtension } from "../src/vrm/extension";

describe("SYNKAI_humanoid_muscles extension", () => {
  it("is optional: no extension -> default profile, no overrides", () => {
    const e = readMuscleExtension({ asset: { version: "2.0" } }, P);
    expect(e.present).toBe(false);
    expect(e.diagnostics).toEqual([]);
    expect(applyOverrides(P, e.overrides).limits.size).toBe(89);
  });

  it("reads the spec example", () => {
    const gltf = {
      extensionsUsed: ["VRMC_vrm", "SYNKAI_humanoid_muscles"],
      extensions: {
        SYNKAI_humanoid_muscles: {
          specVersion: "0.1",
          profile: "synkai.default/0.1",
          limits: {
            "leftUpperArm.abduction": { min: -75, max: 90 },
            "rightUpperArm.abduction": { min: -75, max: 90 },
          },
          disabled: ["leftToes.flexion", "rightToes.flexion"],
          poses: [{ name: "rest", muscles: { "leftUpperArm.abduction": -70, "rightUpperArm.abduction": -70 } }],
        },
      },
    };
    const e = readMuscleExtension(gltf, P);
    expect(e.present).toBe(true);
    expect(e.diagnostics).toEqual([]);
    expect(e.poses).toEqual([{ name: "rest", muscles: { "leftUpperArm.abduction": -70, "rightUpperArm.abduction": -70 } }]);
    const eff = applyOverrides(P, e.overrides);
    expect(eff.limits.get("leftUpperArm.abduction")).toEqual({ minDeg: -75, maxDeg: 90 });
    expect(eff.limits.has("leftToes.flexion")).toBe(false);
    expect(eff.limits.size).toBe(87);
  });

  it("warns when listed in extensionsRequired, and reports bad entries", () => {
    const e = readMuscleExtension(
      {
        extensionsRequired: ["SYNKAI_humanoid_muscles"],
        extensions: {
          SYNKAI_humanoid_muscles: {
            specVersion: "0.1",
            profile: "synkai.default/0.1",
            limits: { "leftUpperArm.abduction": { min: "x" } },
            disabled: "leftToes.flexion",
            poses: [{ name: "p", muscles: { "foo.bar": 1, "head.rotation": 99 } }, { muscles: {} }],
          },
        },
      },
      P,
    );
    const msgs = e.diagnostics.map((d) => `${d.severity}: ${d.message}`);
    expect(msgs.some((m) => m.startsWith("warning") && m.includes("extensionsRequired"))).toBe(true);
    expect(msgs.some((m) => m.includes("limits.\"leftUpperArm.abduction\""))).toBe(true);
    expect(msgs.some((m) => m.includes("disabled must be"))).toBe(true);
    expect(msgs.some((m) => m.includes("foo.bar"))).toBe(true);
    expect(msgs.some((m) => m.includes("poses[1]"))).toBe(true);
    expect(e.poses[0]!.muscles).toEqual({ "head.rotation": 40 });
  });
});
