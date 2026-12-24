import type { ExpressionPreset } from "../vrm/boxmanFace";
import { ARKIT_BLENDSHAPES, anchorWeight, type ArkitBlendshape, type FaceAnchorWeights } from "./arkit";

/**
 * A face anchor's weights to what a VRM 1.0 has: preset expressions and lookAt (faceanchor/README.md §3),
 * or its custom expressions of ARKit's names, if it has them (§4). Pure math, no three.js.
 */

/** Expressions weaker than this are left out. */
export const MIN_WEIGHT = 0.02;
/** lookAt of a full eyeLook* weight (degrees). */
export const LOOK_YAW_DEG = 30;
export const LOOK_PITCH_DEG = 25;
/** A model with at least this many expressions of ARKit's names is made for them. */
export const ARKIT_ENOUGH = 26;

const reader = (w: FaceAnchorWeights) => {
  const g = (name: ArkitBlendshape) => anchorWeight(w, name);
  const both = (name: string) => (g(`${name}Left` as ArkitBlendshape) + g(`${name}Right` as ArkitBlendshape)) / 2;
  return { g, both };
};

/** VRM 1.0 preset expressions. The eyes' direction is lookAt's (anchorLookAt), not lookUp / lookDown / ... */
export function anchorToExpressions(w: FaceAnchorWeights): Partial<Record<ExpressionPreset, number>> {
  const { g, both } = reader(w);
  // the jaw's opening is shared out among the vowels, by the shape of the lips
  const jaw = Math.max(0, g("jawOpen") - g("mouthClose"));
  const funnel = g("mouthFunnel");
  const pucker = g("mouthPucker");
  const smile = both("mouthSmile");
  const frown = both("mouthFrown");
  const all: Partial<Record<ExpressionPreset, number>> = {
    happy: smile * (1 - frown),
    angry: both("browDown") * (1 - smile),
    sad: frown * (1 - smile),
    surprised: Math.min(g("browInnerUp"), both("eyeWide")),
    aa: jaw * (1 - Math.max(funnel, pucker)),
    ih: smile * (1 - jaw) * 0.5,
    ou: pucker * (1 - funnel),
    ee: both("mouthStretch") * (1 - pucker),
    oh: funnel * Math.max(jaw, 0.3),
    blinkLeft: g("eyeBlinkLeft"),
    blinkRight: g("eyeBlinkRight"),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v >= MIN_WEIGHT));
}

/** lookAt in degrees: yaw > 0 = toward the subject's left, pitch > 0 = up; the mean of the two eyes. */
export function anchorLookAt(w: FaceAnchorWeights): { yaw: number; pitch: number } {
  const { g, both } = reader(w);
  // the left eye looking out and the right eye looking in both turn to the left
  const left = (g("eyeLookOutLeft") - g("eyeLookInLeft") + g("eyeLookInRight") - g("eyeLookOutRight")) / 2;
  return { yaw: left * LOOK_YAW_DEG, pitch: (both("eyeLookUp") - both("eyeLookDown")) * LOOK_PITCH_DEG };
}

/** The model's expressions (all their names) are made for a face anchor's weights ("perfect sync"). */
export function hasArkitExpressions(names: Iterable<string>): boolean {
  const have = new Set(names);
  return ARKIT_BLENDSHAPES.filter((n) => have.has(n)).length >= ARKIT_ENOUGH;
}

/**
 * Expression weights for a VRM with the given expression names: ARKit's own where the model is made for
 * them, else the presets; never both (the face would move twice). eyeLook* is left to lookAt either way.
 */
export function anchorToVrm(w: FaceAnchorWeights, names: Iterable<string>): Record<string, number> {
  const have = new Set(names);
  const all: Record<string, number> = hasArkitExpressions(have)
    ? Object.fromEntries(ARKIT_BLENDSHAPES.filter((n) => !n.startsWith("eyeLook")).map((n) => [n, anchorWeight(w, n)]))
    : anchorToExpressions(w);
  return Object.fromEntries(Object.entries(all).filter(([n, v]) => have.has(n) && v >= MIN_WEIGHT));
}
