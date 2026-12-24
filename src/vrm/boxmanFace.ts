import * as THREE from "three";
import { anchorWeight, type ArkitBlendshape, type FaceAnchorWeights } from "../faceAnchor/arkit";

/**
 * Box man face (boxman/README.md §5, §6): small boxes on the front of the head box, VRM 1.0 preset
 * expressions as morph targets, and eye bones for a bone-type lookAt. Also the blendshapes of ARKit's face
 * anchor as morph targets of their own (faceanchor/README.md §2).
 * Lengths are in the base head (0.22 m tall, head bone at the origin); the caller scales by headScale.
 */

type V3 = readonly [number, number, number];

/** VRM 1.0 preset expressions, except neutral (it would change nothing on the box man). */
export const EXPRESSION_PRESETS = [
  "happy",
  "angry",
  "sad",
  "relaxed",
  "surprised",
  "aa",
  "ih",
  "ou",
  "ee",
  "oh",
  "blink",
  "blinkLeft",
  "blinkRight",
  "lookUp",
  "lookDown",
  "lookLeft",
  "lookRight",
] as const;
export type ExpressionPreset = (typeof EXPRESSION_PRESETS)[number];

const EMOTIONS: readonly ExpressionPreset[] = ["happy", "angry", "sad", "relaxed", "surprised"];
const BLINKS: readonly ExpressionPreset[] = ["blink", "blinkLeft", "blinkRight"];
const MOUTHS: readonly ExpressionPreset[] = ["aa", "ih", "ou", "ee", "oh"];

/** ARKit blendshapes the box man's face shows as morph targets (eyeLook* turn the eyes, mouthClose closes jawOpen). */
export const ANCHOR_SHAPES = [
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeWideLeft",
  "eyeWideRight",
  "browDownLeft",
  "browDownRight",
  "browInnerUp",
  "browOuterUpLeft",
  "browOuterUpRight",
  "jawOpen",
  "jawLeft",
  "jawRight",
  "mouthLeft",
  "mouthRight",
  "mouthFunnel",
  "mouthPucker",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthFrownLeft",
  "mouthFrownRight",
] as const satisfies readonly ArkitBlendshape[];
export type AnchorShape = (typeof ANCHOR_SHAPES)[number];
const isAnchorShape = (name: string): name is AnchorShape => (ANCHOR_SHAPES as readonly string[]).includes(name);

// --- layout (base head) ---
const EYE_X = 0.035;
const EYE_Y = 0.12;
const FACE_Z = 0.095;
const WHITE: V3 = [0.015, 0.015, 0.005];
const IRIS: V3 = [0.006, 0.008, 0.002];
const IRIS_Z = 0.1015;
/** Eyeball radius: the eye bone sits this far behind the iris. */
export const EYEBALL_RADIUS = 0.05;
const LID_X = 0.017;
const LID_REST = 0.0002; // half height of an open lid (hidden behind the white's top edge)
const LID_DEPTH = 0.006;
const LID_Z = 0.099; // front at 0.105: in front of the iris (0.1035)
const BROW: V3 = [0.018, 0.003, 0.004];
const BROW_Y = 0.15;
const MOUTH_Y = 0.05;
const MOUTH_CENTER: V3 = [0.018, 0.006, 0.005];
const MOUTH_CORNER: V3 = [0.012, 0.006, 0.005];
/** Where a given eye may sit (base head): inside the head box's front, above the mouth, the brow below the top. */
const EYE_X_RANGE = [0.025, 0.07] as const;
const EYE_Y_RANGE = [0.09, 0.18] as const;
/** The mouth sits this far below the eyes, but not lower than MOUTH_Y_MIN nor higher than the base layout. */
const EYE_TO_MOUTH = EYE_Y - MOUTH_Y;
const MOUTH_Y_MIN = 0.035;
/** How far the iris can move inside the white. */
const ROOM_H = WHITE[0] - IRIS[0];
const ROOM_V = WHITE[1] - IRIS[1];

/** Largest eye rotation (degrees) that keeps the iris inside the white: the lookAt range maps' outputScale. */
export const LOOK_OUTPUT_DEG = {
  horizontal: (Math.atan(ROOM_H / EYEBALL_RADIUS) * 180) / Math.PI,
  vertical: (Math.atan(ROOM_V / EYEBALL_RADIUS) * 180) / Math.PI,
};
export const LOOK_INPUT_MAX_DEG = 90;

/** lookAt range maps' inputMaxValue (degrees), as in VRMC_vrm lookAt. */
export interface LookAtInputMax {
  horizontalInner: number;
  horizontalOuter: number;
  verticalDown: number;
  verticalUp: number;
}
const DEFAULT_INPUT_MAX: LookAtInputMax = {
  horizontalInner: LOOK_INPUT_MAX_DEG,
  horizontalOuter: LOOK_INPUT_MAX_DEG,
  verticalDown: LOOK_INPUT_MAX_DEG,
  verticalUp: LOOK_INPUT_MAX_DEG,
};

type PartKind = "white" | "lid" | "brow" | "mouth" | "corner";
interface Part {
  kind: PartKind;
  /** +1 = model's left (+X), -1 = right, 0 = center */
  side: 1 | -1 | 0;
  center: V3;
  half: V3;
  color: string;
}

/** A part's change at weight 1: scale about scalePivot, then rotate about Z around rotPivot (scaled too), then move. */
interface Xform {
  scale?: V3;
  scalePivot?: V3;
  rotZDeg?: number;
  rotPivot?: V3;
  move?: V3;
}

/** Fraction f of the white covered by the lid: the lid grows down from its top edge. */
const lid = (p: Part, f: number): Xform => ({ scale: [1, Math.max(WHITE[1] * f, LID_REST) / LID_REST, 1], scalePivot: [0, p.center[1] + p.half[1], 0] });
/** Mouth size n: the three mouth boxes scale about the mouth's top center (the top edge stays). */
const mouth = (p: Part, sx: number, sy: number): Xform => ({ scale: [sx, sy, 1], scalePivot: [0, p.center[1] + p.half[1], 0] });
/** Mouth corner turned up (deg > 0) or down about its inner end. */
const corner = (p: Part, deg: number): Xform => ({ rotZDeg: p.side * deg, rotPivot: [p.side * MOUTH_CENTER[0], p.center[1], 0] });
/** Brow's inner end down (deg > 0) or up. */
const browTilt = (p: Part, deg: number): Xform => ({ rotZDeg: p.side * deg, rotPivot: p.center });

function partXform(preset: ExpressionPreset, p: Part): Xform | undefined {
  const k = p.kind;
  switch (preset) {
    case "happy":
      if (k === "lid") return lid(p, 0.5);
      if (k === "brow") return { move: [0, 0.005, 0] };
      if (k === "corner") return corner(p, 20);
      return undefined;
    case "angry":
      if (k === "lid") return lid(p, 0.3);
      if (k === "brow") return { ...browTilt(p, 20), move: [0, -0.004, 0] };
      if (k === "corner") return corner(p, -15);
      return undefined;
    case "sad":
      if (k === "lid") return lid(p, 0.3);
      if (k === "brow") return browTilt(p, -20);
      if (k === "corner") return corner(p, -20);
      return undefined;
    case "relaxed":
      if (k === "lid") return lid(p, 0.5);
      if (k === "corner") return corner(p, 10);
      return undefined;
    case "surprised":
      if (k === "white") return { scale: [1.3, 1.3, 1], scalePivot: p.center };
      if (k === "lid") return { move: [0, WHITE[1] * 0.3, 0] }; // stays at the grown white's top edge
      if (k === "brow") return { move: [0, 0.01, 0] };
      if (k === "mouth" || k === "corner") return mouth(p, 1, 3);
      return undefined;
    case "aa":
      return k === "mouth" || k === "corner" ? mouth(p, 1, 4) : undefined;
    case "ih":
      return k === "mouth" || k === "corner" ? mouth(p, 1.3, 1.5) : undefined;
    case "ou":
      return k === "mouth" || k === "corner" ? mouth(p, 0.5, 2.5) : undefined;
    case "ee":
      return k === "mouth" || k === "corner" ? mouth(p, 1.2, 2.5) : undefined;
    case "oh":
      return k === "mouth" || k === "corner" ? mouth(p, 0.8, 3.5) : undefined;
    case "blink":
      return k === "lid" ? lid(p, 1) : undefined;
    case "blinkLeft":
      return k === "lid" && p.side === 1 ? lid(p, 1) : undefined;
    case "blinkRight":
      return k === "lid" && p.side === -1 ? lid(p, 1) : undefined;
    default:
      return undefined; // look* (iris only)
  }
}

/** A brow with its inner and outer ends moved up by these (m). */
const browEnds = (p: Part, inner: number, outer: number): Xform => ({
  ...browTilt(p, THREE.MathUtils.radToDeg(Math.atan2(outer - inner, 2 * BROW[0]))),
  move: [0, (inner + outer) / 2, 0],
});

/** A part's change at weight 1 of an ARKit blendshape (faceanchor/README.md §2). */
function anchorXform(shape: AnchorShape, p: Part): Xform | undefined {
  const side = shape.endsWith("Left") ? 1 : shape.endsWith("Right") ? -1 : 0;
  const k = p.kind;
  const lips = k === "mouth" || k === "corner";
  switch (shape) {
    case "eyeBlinkLeft":
    case "eyeBlinkRight":
      return k === "lid" && p.side === side ? lid(p, 1) : undefined;
    case "eyeWideLeft":
    case "eyeWideRight":
      return (k === "white" || k === "lid") && p.side === side ? partXform("surprised", p) : undefined;
    case "browDownLeft":
    case "browDownRight":
      return k === "brow" && p.side === side ? browEnds(p, -0.01, 0.002) : undefined;
    case "browInnerUp":
      return k === "brow" ? browEnds(p, 0.012, 0) : undefined;
    case "browOuterUpLeft":
    case "browOuterUpRight":
      return k === "brow" && p.side === side ? browEnds(p, 0, 0.012) : undefined;
    case "jawOpen":
      return lips ? mouth(p, 1, 4) : undefined;
    case "jawLeft":
    case "jawRight":
      return lips ? { move: [side * 0.008, 0, 0] } : undefined;
    case "mouthLeft":
    case "mouthRight":
      return lips ? { move: [side * 0.012, 0, 0] } : undefined;
    case "mouthFunnel":
      return lips ? mouth(p, 0.7, 2.5) : undefined;
    case "mouthPucker":
      return lips ? mouth(p, 0.4, 1.5) : undefined;
    case "mouthStretchLeft":
    case "mouthStretchRight":
      return lips ? mouth(p, 1.2, 1) : undefined;
    case "mouthSmileLeft":
    case "mouthSmileRight":
      return k === "corner" && p.side === side ? corner(p, 20) : undefined;
    case "mouthFrownLeft":
    case "mouthFrownRight":
      return k === "corner" && p.side === side ? corner(p, -20) : undefined;
  }
}

/** Iris change at weight 1 (eye-bone local, iris center at the origin). */
function irisXform(preset: ExpressionPreset): Xform | undefined {
  switch (preset) {
    case "surprised":
      return { scale: [0.7, 0.7, 1], scalePivot: [0, 0, 0] };
    case "lookUp":
      return { move: [0, ROOM_V, 0] };
    case "lookDown":
      return { move: [0, -ROOM_V, 0] };
    case "lookLeft": // toward the model's left (+X)
      return { move: [ROOM_H, 0, 0] };
    case "lookRight":
      return { move: [-ROOM_H, 0, 0] };
    default:
      return undefined;
  }
}

function applyXform(x: Xform, v: THREE.Vector3): THREE.Vector3 {
  const out = v.clone();
  const sp = new THREE.Vector3(...(x.scalePivot ?? [0, 0, 0]));
  const rp = new THREE.Vector3(...(x.rotPivot ?? [0, 0, 0]));
  if (x.scale) {
    const s = new THREE.Vector3(...x.scale);
    out.sub(sp).multiply(s).add(sp);
    rp.sub(sp).multiply(s).add(sp);
  }
  if (x.rotZDeg) out.sub(rp).applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(x.rotZDeg)).add(rp);
  if (x.move) out.add(new THREE.Vector3(...x.move));
  return out;
}

/**
 * One geometry from boxes (vertex colors), with a relative morph target per name.
 * `xform(name, partIndex)` gives each box's change at weight 1 (in the geometry's space).
 */
function boxesGeometry<T extends string>(
  boxes: ReadonlyArray<{ center: V3; half: V3; color: string }>,
  names: readonly T[],
  xform: (name: T, i: number) => Xform | undefined,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const owner: number[] = []; // box index of each vertex
  const c = new THREE.Color();
  boxes.forEach((b, i) => {
    const g = new THREE.BoxGeometry(b.half[0] * 2, b.half[1] * 2, b.half[2] * 2);
    g.translate(...b.center);
    const base = pos.length / 3;
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    c.set(b.color);
    for (let v = 0; v < p.count; v++) {
      pos.push(p.getX(v), p.getY(v), p.getZ(v));
      nrm.push(n.getX(v), n.getY(v), n.getZ(v));
      col.push(c.r, c.g, c.b);
      owner.push(i);
    }
    for (const k of g.getIndex()!.array) idx.push(base + k);
    g.dispose();
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  geom.morphTargetsRelative = true;
  // three.js would add up the bounds of all the targets: a box far larger than the face with many of them
  const bounds = new THREE.Box3().setFromArray(pos);
  geom.morphAttributes.position = names.map((name) => {
    const d = new Float32Array(pos.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < owner.length; i++) {
      const x = xform(name, owner[i]!);
      if (!x) continue;
      v.fromArray(pos, i * 3);
      const to = applyXform(x, v);
      bounds.expandByPoint(to);
      to.sub(v).toArray(d, i * 3);
    }
    const attr = new THREE.Float32BufferAttribute(d, 3);
    attr.name = name;
    return attr;
  });
  geom.boundingBox = bounds;
  return geom;
}

export interface FaceColors {
  skin: string;
  eyeWhite: string;
  iris: string;
  brow: string;
  mouth: string;
}

export interface BoxmanFace {
  /** Child of the head node: the face boxes (whites, lids, brows, mouth). */
  group: THREE.Group;
  /** Eye bones (children of the head node), with the irises. */
  eyes: { leftEye: THREE.Object3D; rightEye: THREE.Object3D };
  /** lookAt.offsetFromHeadBone (head-local, scaled): midpoint of the eyes. */
  offsetFromHeadBone: V3;
  meshes: THREE.Mesh[];
  setExpression(name: ExpressionPreset, weight: number): void;
  getExpression(name: ExpressionPreset): number;
  /** yaw > 0 = toward the model's left (+X), pitch > 0 = up; degrees. */
  setLookAt(yawDeg: number, pitchDeg: number): void;
  /**
   * Move the face and the eyes by ARKit's blendshapes instead of the expressions and lookAt
   * (faceanchor/README.md §2). undefined: back to those, as they were set last.
   */
  setFaceAnchor(weights: FaceAnchorWeights | undefined): void;
  dispose(): void;
}

/** Range map (VRM lookAt): input degrees -> eye rotation degrees. */
function rangeMap(inputDeg: number, inputMaxDeg: number, outputDeg: number): number {
  const max = Math.max(inputMaxDeg, 1e-6);
  return (Math.min(Math.abs(inputDeg), max) / max) * outputDeg;
}

/**
 * Eye rotation (degrees) for a lookAt yaw / pitch. side: +1 = left eye. Turning toward its own side is
 * outward (rangeMapHorizontalOuter), as three-vrm's bone applier does. The output scales are the box
 * man's own (the iris stays inside the white); the input maxima may come from a VRM.
 */
export function eyeAngles(side: 1 | -1, yawDeg: number, pitchDeg: number, inputMax: LookAtInputMax = DEFAULT_INPUT_MAX): { yaw: number; pitch: number } {
  const outward = side * yawDeg > 0;
  return {
    yaw: Math.sign(yawDeg) * rangeMap(yawDeg, outward ? inputMax.horizontalOuter : inputMax.horizontalInner, LOOK_OUTPUT_DEG.horizontal),
    pitch: Math.sign(pitchDeg) * rangeMap(pitchDeg, pitchDeg > 0 ? inputMax.verticalUp : inputMax.verticalDown, LOOK_OUTPUT_DEG.vertical),
  };
}

/** Eye rotation (degrees) for the eyeLook* weights, each eye by its own: weight 1 = the iris at the white's edge. */
export function anchorEyeAngles(side: 1 | -1, w: FaceAnchorWeights): { yaw: number; pitch: number } {
  const g = (dir: "In" | "Out" | "Up" | "Down") => anchorWeight(w, `eyeLook${dir}${side === 1 ? "Left" : "Right"}`);
  return {
    yaw: side * (g("Out") - g("In")) * LOOK_OUTPUT_DEG.horizontal,
    pitch: (g("Up") - g("Down")) * LOOK_OUTPUT_DEG.vertical,
  };
}

export interface FaceOptions {
  /** Left eye relative to the head bone (m): distance from the center line and height. Default: the base layout. */
  eye?: { x: number; y: number };
  inputMax?: LookAtInputMax;
}

export function createBoxmanFace(head: THREE.Object3D, headScale: number, colors: FaceColors, opts: FaceOptions = {}): BoxmanFace {
  // eyes (with lids and brows) at the given place, kept on the face: base-head units
  const eyeX = opts.eye ? THREE.MathUtils.clamp(opts.eye.x / headScale, EYE_X_RANGE[0], EYE_X_RANGE[1]) : EYE_X;
  const eyeY = opts.eye ? THREE.MathUtils.clamp(opts.eye.y / headScale, EYE_Y_RANGE[0], EYE_Y_RANGE[1]) : EYE_Y;
  const mouthY = THREE.MathUtils.clamp(eyeY - EYE_TO_MOUTH, MOUTH_Y_MIN, MOUTH_Y);
  const inputMax = opts.inputMax ?? DEFAULT_INPUT_MAX;
  const parts: Part[] = [];
  for (const side of [1, -1] as const) {
    const x = side * eyeX;
    const lidTop = eyeY + WHITE[1];
    parts.push(
      { kind: "white", side, center: [x, eyeY, FACE_Z], half: WHITE, color: colors.eyeWhite },
      { kind: "lid", side, center: [x, lidTop - LID_REST, LID_Z], half: [LID_X, LID_REST, LID_DEPTH], color: colors.skin },
      { kind: "brow", side, center: [x, eyeY + BROW_Y - EYE_Y, FACE_Z], half: BROW, color: colors.brow },
      { kind: "corner", side, center: [side * (MOUTH_CENTER[0] + MOUTH_CORNER[0]), mouthY, FACE_Z], half: MOUTH_CORNER, color: colors.mouth },
    );
  }
  parts.push({ kind: "mouth", side: 0, center: [0, mouthY, FACE_Z], half: MOUTH_CENTER, color: colors.mouth });

  const material = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, vertexColors: true });
  const faceGeom = boxesGeometry(parts, [...EXPRESSION_PRESETS, ...ANCHOR_SHAPES], (name, i) =>
    isAnchorShape(name) ? anchorXform(name, parts[i]!) : partXform(name, parts[i]!),
  );
  const faceMesh = new THREE.Mesh(faceGeom, material);
  faceMesh.name = "Face";
  const group = new THREE.Group();
  group.name = "Face";
  group.scale.setScalar(headScale);
  group.add(faceMesh);
  head.add(group);

  const irisGeom = boxesGeometry([{ center: [0, 0, 0], half: IRIS, color: colors.iris }], EXPRESSION_PRESETS, (preset) => irisXform(preset));
  const meshes: THREE.Mesh[] = [faceMesh];
  const makeEye = (side: 1 | -1) => {
    const eye = new THREE.Object3D();
    eye.name = side === 1 ? "leftEye" : "rightEye";
    eye.position.set(side * eyeX * headScale, eyeY * headScale, (IRIS_Z - EYEBALL_RADIUS) * headScale);
    const iris = new THREE.Mesh(irisGeom, material);
    iris.name = `${eye.name}Iris`;
    iris.scale.setScalar(headScale);
    iris.position.set(0, 0, EYEBALL_RADIUS * headScale);
    eye.add(iris);
    head.add(eye);
    meshes.push(iris);
    return eye;
  };
  const leftEye = makeEye(1);
  const rightEye = makeEye(-1);

  const weights = new Map<ExpressionPreset, number>(EXPRESSION_PRESETS.map((p) => [p, 0]));
  let anchor: FaceAnchorWeights | undefined;
  const look = { yaw: 0, pitch: 0 };
  /** Influence of an ARKit morph target. */
  const anchorInfluence = (name: AnchorShape): number => {
    if (!anchor) return 0;
    const w = anchorWeight(anchor, name);
    if (name === "jawOpen") return Math.max(0, w - anchorWeight(anchor, "mouthClose"));
    // a closed eye's lid covers the white at its own size
    if (name === "eyeWideLeft") return w * (1 - anchorWeight(anchor, "eyeBlinkLeft"));
    if (name === "eyeWideRight") return w * (1 - anchorWeight(anchor, "eyeBlinkRight"));
    return w;
  };
  const refresh = () => {
    // VRM overrides: the emotions blend out blink and mouth (overrideBlink / overrideMouth = "blend")
    let blinkK = 1;
    let mouthK = 1;
    for (const e of EMOTIONS) {
      blinkK *= 1 - weights.get(e)!;
      mouthK *= 1 - weights.get(e)!;
    }
    for (const mesh of meshes) {
      EXPRESSION_PRESETS.forEach((p, i) => {
        let w = weights.get(p)!;
        if (BLINKS.includes(p)) w *= blinkK;
        if (MOUTHS.includes(p)) w *= mouthK;
        mesh.morphTargetInfluences![i] = anchor ? 0 : w;
      });
    }
    ANCHOR_SHAPES.forEach((name, i) => (faceMesh.morphTargetInfluences![EXPRESSION_PRESETS.length + i] = anchorInfluence(name)));
    turnEyes();
  };
  const turnEyes = () => {
    for (const [side, eye] of [
      [1, leftEye],
      [-1, rightEye],
    ] as const) {
      const a = anchor ? anchorEyeAngles(side, anchor) : eyeAngles(side, look.yaw, look.pitch, inputMax);
      // yaw about +Y (outer), then pitch about X (inner); +Z turns up for a negative X rotation
      eye.quaternion.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-a.pitch), THREE.MathUtils.degToRad(a.yaw), 0, "YXZ"));
    }
  };

  return {
    group,
    eyes: { leftEye, rightEye },
    offsetFromHeadBone: [0, eyeY * headScale, FACE_Z * headScale],
    meshes,
    setExpression: (name, weight) => {
      weights.set(name, THREE.MathUtils.clamp(weight, 0, 1));
      refresh();
    },
    getExpression: (name) => weights.get(name) ?? 0,
    setLookAt: (yawDeg, pitchDeg) => {
      look.yaw = yawDeg;
      look.pitch = pitchDeg;
      turnEyes();
    },
    setFaceAnchor: (w) => {
      anchor = w && { ...w };
      refresh();
    },
    dispose: () => {
      faceGeom.dispose();
      irisGeom.dispose();
      material.dispose();
    },
  };
}
