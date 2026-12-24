/**
 * The 52 blendshapes of ARKit's face anchor (ARFaceAnchor.BlendShapeLocation; faceanchor/README.md §1).
 * Weights are 0..1; Left / Right are the subject's own sides. MediaPipe's Face Landmarker gives the same
 * names without tongueOut (and with a _neutral, which is ignored).
 */
export const ARKIT_BLENDSHAPES = [
  "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
  "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
  "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight", "eyeLookInLeft", "eyeLookInRight",
  "eyeLookOutLeft", "eyeLookOutRight", "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
  "eyeWideLeft", "eyeWideRight",
  "jawForward", "jawLeft", "jawOpen", "jawRight",
  "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight", "mouthFunnel",
  "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight", "mouthPressLeft", "mouthPressRight", "mouthPucker",
  "mouthRight", "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper", "mouthSmileLeft",
  "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight",
  "noseSneerLeft", "noseSneerRight", "tongueOut",
] as const;
export type ArkitBlendshape = (typeof ARKIT_BLENDSHAPES)[number];

/** The VRM expression (BlendShapeClip) of a blendshape: its name with a capital, as models have it (faceanchor/README.md §4). */
export const clipName = (name: ArkitBlendshape): string => name[0]!.toUpperCase() + name.slice(1);

/** Blendshape name -> weight. Names left out are 0; names that are not ARKit's are ignored. */
export type FaceAnchorWeights = Readonly<Partial<Record<string, number>>>;

/** A weight, clamped to 0..1 (missing or not a number: 0). */
export function anchorWeight(w: FaceAnchorWeights, name: ArkitBlendshape): number {
  const v = w[name];
  return v !== undefined && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** The face in a mirror: the left and the right swapped. */
export function mirrorFaceAnchor(w: FaceAnchorWeights): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, v] of Object.entries(w)) {
    if (v === undefined) continue;
    out[name.replace(/(Left|Right)$/, (s) => (s === "Left" ? "Right" : "Left"))] = v;
  }
  return out;
}
