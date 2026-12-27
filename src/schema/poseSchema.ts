// JSON Schema (draft-07, what VS Code supports best) of the pose JSON 0.2, built from a profile.
// Written to public/schema/ by `npm run schema`; tests/poseSchema.test.ts fails when the file is out of date.
import { partBones, POSE_PART_NAMES } from "../muscles/hierarchy";
import type { Profile } from "../muscles/profile";
import { POSE_FORMAT, POSE_SCHEMA_URL, POSE_VERSION } from "../pose/pose";
import { BODY_KEYS, LOOK_AT_MAX_DEG, MIN_HEADS, POSE_EXPRESSIONS } from "../pose/sections";
import { boneJa, muscleJa } from "../ui/ja";

const BODY_JA: Readonly<Record<(typeof BODY_KEYS)[number], string>> = {
  height: "身長（頭頂の高さ、m）",
  heads: "頭身（身長 ÷ 頭の高さ）",
  shoulderWidth: "左右の UpperArm の間隔（m）",
  hipWidth: "左右の UpperLeg の間隔（m）",
  armLength: "UpperArm から Hand までの長さ（m）",
  legLength: "UpperLeg の高さ（股下、m）",
};

const numbers = (n: number, description: string) => ({ type: "array", description, items: { type: "number" }, minItems: n, maxItems: n });
const weight = { type: "number", minimum: 0, maximum: 1 };

export function buildPoseSchema(profile: Profile): Record<string, unknown> {
  const inPart = (parts: typeof POSE_PART_NAMES) => ({ pattern: `^(${parts.flatMap((p) => partBones(profile, p)).join("|")})\\.` });
  const hasParts = { required: ["parts"] };
  const muscles = Object.fromEntries(
    [...profile.muscleMap.values()].map((m) => {
      const ja = muscleJa(m.name);
      const description = `${boneJa(m.bone, { profile }) ?? m.bone} ${ja?.term ?? m.movement}（度、${m.minDeg}〜${m.maxDeg}）。${ja ? `+ = ${ja.positive}` : ""}`;
      return [m.name, { type: "number", minimum: m.minDeg, maximum: m.maxDeg, description }];
    }),
  );
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: POSE_SCHEMA_URL,
    title: `SYNKAI humanoid pose ${POSE_VERSION} (${profile.id})`,
    description: "tpose_muscle/SYNKAI_tpose_muscles.md のポーズ表記。書かないセクションは「変更しない」。",
    type: "object",
    required: ["format", "version"],
    additionalProperties: false,
    properties: {
      $schema: { type: "string" },
      format: { const: POSE_FORMAT },
      version: { const: POSE_VERSION },
      profile: { const: profile.id, description: "マッスルの軸・順序・可動域を決めるプロファイル。省略時は既定" },
      parts: {
        type: "array",
        description: "部分ポーズの部位。muscles はこの部位の部分木を上書きする（書かないマッスルは 0°、部位の外は変更しない）。省略時は全身。leftHand / rightHand は指だけで、手首は含まない",
        items: { enum: POSE_PART_NAMES },
        minItems: 1,
        uniqueItems: true,
      },
      body: {
        type: "object",
        description: "T-Pose の体形（box マンのパラメーター）。VRM の体形は変えない",
        additionalProperties: false,
        properties: Object.fromEntries(
          BODY_KEYS.map((k) => [k, { type: "number", ...(k === "heads" ? { minimum: MIN_HEADS } : { exclusiveMinimum: 0 }), description: BODY_JA[k] }]),
        ),
      },
      root: {
        type: "object",
        description: "hips のワールド位置と回転。{} はレストの位置・回転なし",
        additionalProperties: false,
        properties: {
          position: numbers(3, "ワールド位置 [x, y, z]（m）"),
          rotation: numbers(4, "ワールド回転のクォータニオン [x, y, z, w]"),
        },
      },
      muscles: {
        type: "object",
        description: "マッスル名 → 角度（度）。書かないマッスルは 0°。{} は T-Pose",
        additionalProperties: false,
        properties: muscles,
      },
      expressions: {
        type: "object",
        description: "VRM の expression の重み（0〜1）。書かない expression は 0",
        additionalProperties: false,
        properties: {
          preset: { type: "object", additionalProperties: false, properties: Object.fromEntries(POSE_EXPRESSIONS.map((n) => [n, weight])) },
          custom: {
            type: "object",
            description: "モデルが持つ custom expression（例: BrowDownLeft）",
            propertyNames: { not: { enum: [...POSE_EXPRESSIONS, "lookUp", "lookDown", "lookLeft", "lookRight"] } },
            additionalProperties: weight,
          },
        },
      },
      lookAt: {
        type: "object",
        description: "視線（head 基準、度）",
        additionalProperties: false,
        properties: {
          yaw: { type: "number", minimum: -LOOK_AT_MAX_DEG.yaw, maximum: LOOK_AT_MAX_DEG.yaw, description: "+ = モデルの左" },
          pitch: { type: "number", minimum: -LOOK_AT_MAX_DEG.pitch, maximum: LOOK_AT_MAX_DEG.pitch, description: "+ = 上" },
        },
      },
    },
    // the muscles of a partial pose are in its parts: in one of the known parts, and in none that is not listed
    allOf: [
      { if: hasParts, then: { properties: { muscles: { propertyNames: inPart(POSE_PART_NAMES) } } } },
      ...POSE_PART_NAMES.map((p) => ({
        if: { ...hasParts, properties: { parts: { not: { contains: { const: p } } } } },
        then: { properties: { muscles: { propertyNames: { not: inPart([p]) } } } },
      })),
    ],
  };
}
