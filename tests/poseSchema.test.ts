import { describe, expect, it } from "vitest";
import { defaultProfile as P } from "../src/muscles";
import { parsePoseJson, serializePoseJson } from "../src/pose";
import { PRESETS } from "../src/ui/presets";
import { parsePoseText } from "../src/pose";
import { buildPoseSchema } from "../src/schema/poseSchema";

const schema = buildPoseSchema(P);

/** Just the keywords the schema uses; an unknown one throws, so that none goes unchecked. */
function valid(s: any, v: any): boolean {
  const isObj = typeof v === "object" && v !== null && !Array.isArray(v);
  return Object.entries(s).every(([k, a]: [string, any]) => {
    switch (k) {
      case "$schema": case "$id": case "title": case "description": case "default": case "then": return true;
      case "type": return a === "object" ? isObj : a === "array" ? Array.isArray(v) : typeof v === a;
      case "const": return v === a;
      case "enum": return a.includes(v);
      case "not": return !valid(a, v);
      case "allOf": return a.every((x: any) => valid(x, v));
      case "if": return !valid(a, v) || valid(s.then, v);
      case "required": return !isObj || a.every((x: string) => x in v);
      case "properties": return !isObj || Object.entries(a).every(([p, x]) => !(p in v) || valid(x, v[p]));
      case "additionalProperties": return !isObj || Object.keys(v).every((p) => p in (s.properties ?? {}) || (a !== false && valid(a, v[p])));
      case "propertyNames": return !isObj || Object.keys(v).every((p) => valid(a, p));
      case "pattern": return typeof v !== "string" || new RegExp(a).test(v);
      case "minimum": return typeof v !== "number" || v >= a;
      case "maximum": return typeof v !== "number" || v <= a;
      case "exclusiveMinimum": return typeof v !== "number" || v > a;
      case "items": return !Array.isArray(v) || v.every((x) => valid(a, x));
      case "minItems": return !Array.isArray(v) || v.length >= a;
      case "contains": return !Array.isArray(v) || v.some((x) => valid(a, x));
      case "uniqueItems": return !Array.isArray(v) || new Set(v).size === v.length;
      case "maxItems": return !Array.isArray(v) || v.length <= a;
      default: throw new Error(`unsupported keyword ${k}`);
    }
  });
}

const doc = (o: object) => ({ format: "synkai.humanoidPose", version: "0.2", ...o });

describe("pose JSON Schema", () => {
  it("public/schema/pose-0.2.schema.json is up to date (npm run schema)", async () => {
    await expect(JSON.stringify(schema, null, 2) + "\n").toMatchFileSnapshot("../public/schema/pose-0.2.schema.json");
  });

  it("lists every muscle", () => {
    expect(Object.keys((schema.properties as any).muscles.properties)).toHaveLength(89);
  });

  // the schema and the parser must agree
  const GOOD = [
    {},
    { root: {}, muscles: {} },
    { root: { position: [0, 1, 0], rotation: [0, 0, 0, 1] }, muscles: { "head.rotation": 15 } },
    { parts: ["leftHand"], muscles: { "leftIndexProximal.curl": 60, "leftThumbMetacarpal.spread": 5 } },
    { parts: ["legs"], muscles: { "leftUpperLeg.flexion": 90, "rightToes.flexion": 5 }, root: { position: [0, 0.5, 0] } },
    { parts: ["leftHand", "rightHand"], muscles: { "leftIndexProximal.curl": 60, "rightIndexProximal.curl": 60 } },
    { expressions: { preset: { happy: 0.6 }, custom: { BrowDownLeft: 0.3 } }, lookAt: { yaw: 15, pitch: -5 } },
    { body: { height: 1.58, heads: 6 } },
  ];
  const BAD = [
    { muscle: {} },
    { muscles: { "head.nod": 1 } },
    { muscles: { "neck.flexion": 999 } },
    { parts: ["leftHand"], muscles: { "leftHand.flexion": 10 } },
    { parts: ["leftHand"], muscles: { "rightIndexProximal.curl": 60 } },
    { parts: ["legs"], muscles: { "spine.flexion": 10 } },
    { parts: ["arms"] },
    { parts: [] },
    { parts: ["legs", "legs"] },
    { parts: "legs" },
    { root: { bone: "leftHand" } },
    { root: { position: [0, 1] } },
    { expressions: { preset: { hapy: 1 } } },
    { expressions: { preset: { lookUp: 1 } } },
    { expressions: { custom: { happy: 1 } } },
    { expressions: { preset: { happy: 2 } } },
    { lookAt: { yaw: 0, roll: 1 } },
    { lookAt: { pitch: 100 } },
    { body: { heads: 0.5 } },
    { body: { height: 0 } },
  ];
  it.each(GOOD.map((o) => [JSON.stringify(o), o] as const))("accepts %s", (_, o) => {
    expect(valid(schema, doc(o))).toBe(true);
    expect(parsePoseJson(JSON.stringify(doc(o))).diagnostics).toEqual([]);
  });
  it.each(BAD.map((o) => [JSON.stringify(o), o] as const))("rejects %s", (_, o) => {
    expect(valid(schema, doc(o))).toBe(false);
    expect(parsePoseJson(JSON.stringify(doc(o))).diagnostics).not.toEqual([]);
  });

  it("accepts what the serializer writes", () => {
    for (const p of PRESETS) expect(valid(schema, JSON.parse(serializePoseJson(parsePoseText(p.text).pose)))).toBe(true);
  });
});
