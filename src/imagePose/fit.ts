import {
  add,
  cross,
  dot,
  length,
  mat3FromColumns,
  mat3Mul,
  mat3Transpose,
  normalize,
  QUAT_IDENTITY,
  quatConjugate,
  quatFromMat3,
  quatFromTo,
  quatMul,
  quatPow,
  quatRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../muscles/math";
import { boneRotation } from "../muscles/compose";
import { decomposeBone } from "../muscles/decompose";
import type { MuscleLimit, Profile } from "../muscles/profile";
import { clampDeg } from "../muscles/range";
import type { BoxmanParams } from "../vrm/boxman";
import type { ExpressionPreset } from "../vrm/boxmanFace";

/**
 * Fit the box man to what MediaPipe found in an image (boxman/README.md §7): body shape, pose (muscles and
 * root), expressions and lookAt. Pure math, no three.js and no MediaPipe: detect.ts turns the MediaPipe
 * results into a Detection.
 *
 * Frames: MediaPipe world landmarks have x = image right, y = image down, z = away from the camera. The spec
 * frame is Y-up with the model facing +Z, +X = model's left. A person facing the camera faces the camera
 * (+Z after the conversion), and their left is the image's right (+X): (x, y, z) -> (x, -y, -z).
 */

export type Pt2 = readonly [number, number];

export interface Detection {
  /** Image size in pixels. */
  image: { width: number; height: number };
  /** One person (33 BlazePose landmarks). */
  pose?: {
    /** World landmarks (m, MediaPipe frame, origin between the hips). */
    world: readonly Vec3[];
    /** Image landmarks (pixels). */
    image: readonly Pt2[];
    /** Visibility (0..1) of each landmark. */
    visibility: readonly number[];
  };
  /** Hands (21 landmarks each), not yet assigned to a side. */
  hands: ReadonlyArray<{
    world: readonly Vec3[];
    image: readonly Pt2[];
    /** MediaPipe's handedness: the subject's hand (for a non-mirrored image). */
    handedness?: "left" | "right";
  }>;
  /** One face (478 landmarks). */
  face?: {
    image: readonly Pt2[];
    /** Facial transformation matrix (4×4, column-major): canonical face -> camera (x right, y up, z toward the viewer). */
    matrix?: readonly number[];
    /** Blendshape name -> score (0..1). *Left / *Right are the subject's sides. */
    blendshapes: Readonly<Record<string, number>>;
  };
}

/** MediaPipe frame -> spec frame. */
export const toSpec = (v: Vec3): Vec3 => [v[0], 0 - v[1], 0 - v[2]];

// BlazePose landmark indices
const NOSE = 0, L_EAR = 7, R_EAR = 8;
const SIDE_LM = {
  left: { sh: 11, el: 13, wr: 15, pinky: 17, index: 19, hip: 23, knee: 25, ank: 27, heel: 29, foot: 31 },
  right: { sh: 12, el: 14, wr: 16, pinky: 18, index: 20, hip: 24, knee: 26, ank: 28, heel: 30, foot: 32 },
} as const;
type Side = keyof typeof SIDE_LM;
const SIDES: readonly Side[] = ["left", "right"];
/** Hand landmark index of each finger's joints (first = the bone's head). */
const FINGER_LM: ReadonlyArray<[string, readonly string[], readonly number[]]> = [
  ["Thumb", ["Metacarpal", "Proximal", "Distal"], [1, 2, 3, 4]],
  ["Index", ["Proximal", "Intermediate", "Distal"], [5, 6, 7, 8]],
  ["Middle", ["Proximal", "Intermediate", "Distal"], [9, 10, 11, 12]],
  ["Ring", ["Proximal", "Intermediate", "Distal"], [13, 14, 15, 16]],
  ["Little", ["Proximal", "Intermediate", "Distal"], [17, 18, 19, 20]],
];
/** Face mesh: upper forehead and chin. */
const FACE_TOP = 10, FACE_CHIN = 152;

/** Landmarks below this visibility are not used. */
export const MIN_VISIBILITY = 0.5;
/** A reference direction is used when it is at least this far (sin of the angle) from the bone's direction. */
const MIN_REF_SIN = 0.25;

// --- body shape (§7.1) ---

// The base shape of the box man (boxman/README.md §2): UpperLeg 0.90, Foot 0.08, UpperArm 1.36, head bone 1.50,
// head 0.22 (height 1.72).
const BASE_LEG = 0.9;
const BASE_FOOT = 0.08;
const BASE_UPPER_ARM_Y = 1.36;
const BASE_HEAD_Y = 1.5;
const BASE_HEAD = 0.22;
/** Chin to the head top, over chin to the upper forehead (face mesh points 152 and 10). */
const HEAD_OVER_FACE = 1.22;

export interface ShapeResult {
  params: BoxmanParams;
  warnings: string[];
}

const mid = (a: Vec3, b: Vec3): Vec3 => scale(add(a, b), 0.5);
const dist2 = (a: Pt2, b: Pt2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid2 = (a: Pt2, b: Pt2): Pt2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/**
 * Body shape from the world landmarks' segment lengths (they do not depend on the pose). Missing parts get
 * the base shape's proportions.
 */
export function estimateShape(det: Detection): ShapeResult {
  const warnings: string[] = [];
  const pose = det.pose;
  if (!pose) throw new Error("no person found in the image");
  const w = (i: number) => toSpec(pose.world[i]!);
  const seen = (...idx: number[]) => idx.every((i) => (pose.visibility[i] ?? 0) >= MIN_VISIBILITY);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
  const L = SIDE_LM.left, R = SIDE_LM.right;

  const torso = length(sub(mid(w(L.sh), w(R.sh)), mid(w(L.hip), w(R.hip))));
  const shoulderWidth = length(sub(w(L.sh), w(R.sh)));
  const hipWidth = length(sub(w(L.hip), w(R.hip)));
  const arms = SIDES.filter((s) => seen(SIDE_LM[s].sh, SIDE_LM[s].el, SIDE_LM[s].wr)).map((s) => {
    const m = SIDE_LM[s];
    return length(sub(w(m.el), w(m.sh))) + length(sub(w(m.wr), w(m.el)));
  });
  const legs = SIDES.filter((s) => seen(SIDE_LM[s].hip, SIDE_LM[s].knee, SIDE_LM[s].ank)).map((s) => {
    const m = SIDE_LM[s];
    return (length(sub(w(m.knee), w(m.hip))) + length(sub(w(m.ank), w(m.knee)))) * (BASE_LEG / (BASE_LEG - BASE_FOOT));
  });
  // the trunk in the base shape: UpperLeg -> UpperArm 0.46, UpperLeg -> head bone 0.60
  const trunkK = torso / (BASE_UPPER_ARM_Y - BASE_LEG);
  const legLength = avg(legs) ?? (warnings.push("脚が見えないので、股下は胴の長さから決めました"), BASE_LEG * trunkK);
  const armLength = avg(arms) ?? (warnings.push("腕が見えないので、腕の長さは胴の長さから決めました"), (0.66 - 0.16) * trunkK);
  const headY = legLength + (BASE_HEAD_Y - BASE_LEG) * trunkK;

  // head: the face's height in the image, scaled to meters by the trunk (shoulders, hips) seen in the image
  let head: number | undefined;
  const face = det.face;
  if (face && face.image[FACE_TOP] && face.image[FACE_CHIN]) {
    const img = pose.image;
    const pxTrunk =
      dist2(mid2(img[L.sh]!, img[R.sh]!), mid2(img[L.hip]!, img[R.hip]!)) + dist2(img[L.sh]!, img[R.sh]!);
    const mTrunk = torso + shoulderWidth;
    if (pxTrunk > 0) head = (dist2(face.image[FACE_TOP]!, face.image[FACE_CHIN]!) * HEAD_OVER_FACE * mTrunk) / pxTrunk;
  }
  if (head === undefined) {
    warnings.push("顔が見つからないので、頭の大きさは基準形の比率にしました");
    head = (BASE_HEAD * headY) / BASE_HEAD_Y;
  }
  const height = headY + head;
  return {
    params: { height, heads: height / head, shoulderWidth, hipWidth, armLength, legLength },
    warnings,
  };
}

// --- pose (§7.2) ---

/** VRM humanoid parents of the bones the fit sets (others keep identity). */
const PARENT: Readonly<Record<string, string>> = (() => {
  const p: Record<string, string> = { spine: "hips", chest: "spine", upperChest: "chest", neck: "upperChest", head: "neck" };
  for (const s of SIDES) {
    p[`${s}UpperLeg`] = "hips";
    p[`${s}LowerLeg`] = `${s}UpperLeg`;
    p[`${s}Foot`] = `${s}LowerLeg`;
    p[`${s}Toes`] = `${s}Foot`;
    p[`${s}Shoulder`] = "upperChest";
    p[`${s}UpperArm`] = `${s}Shoulder`;
    p[`${s}LowerArm`] = `${s}UpperArm`;
    p[`${s}Hand`] = `${s}LowerArm`;
    for (const [f, segs] of FINGER_LM) {
      let parent = `${s}Hand`;
      for (const seg of segs) {
        p[`${s}${f}${seg}`] = parent;
        parent = `${s}${f}${seg}`;
      }
    }
  }
  return p;
})();

const ARM_BONES: readonly string[] = [
  "UpperArm",
  "LowerArm",
  "Hand",
  ...FINGER_LM.flatMap(([f, segs]) => segs.map((seg) => f + seg)),
];
const LEG_BONES: readonly string[] = ["UpperLeg", "LowerLeg", "Foot", "Toes"];
const other = (s: Side): Side => (s === "left" ? "right" : "left");

/**
 * A limb that is not seen copies the other side's muscles (the mirror pose); with neither side seen, both
 * stay in the T-Pose.
 */
function mirrorUnseen(f: Fitter, seen: readonly Side[], what: string, bones: readonly string[], warnings: string[]) {
  for (const s of SIDES) {
    if (seen.includes(s)) continue;
    if (seen.includes(other(s))) {
      f.mirror(other(s), s, bones);
      warnings.push(`${s} の${what}が見えないので、${other(s)} の鏡像にしました`);
    } else {
      warnings.push(`${s} の${what}が見えないので動かしません`);
    }
  }
}

/** Share of the hips -> shoulders rotation reached at each trunk bone (spine, chest, upperChest). */
const TRUNK_SHARE: ReadonlyArray<[string, number]> = [
  ["spine", 0.45],
  ["chest", 0.78],
  ["upperChest", 1],
];
/** Without the face: the nose seen from the ears points this much below the head's forward (+Z). */
const NOSE_FROM_EARS: Vec3 = normalize([0, -0.2, 1]);
/** lookAt: a full eyeLook* blendshape (1.0), in degrees. */
export const LOOK_GAIN_DEG = 30;

export interface FitInput {
  profile: Profile;
  /** Effective limits of the enabled muscles (others stay 0°). */
  limits: ReadonlyMap<string, MuscleLimit>;
  /** T-Pose world position of every bone head (spec frame), hips included. */
  rest: ReadonlyMap<string, Vec3>;
}

export interface FitResult {
  /** Muscle name -> degrees (clamped, 0° left out). */
  muscles: Record<string, number>;
  /** hips: on the ground (lowest foot), rotated as the hips in the image. */
  root: { position: Vec3; rotation: Quat };
  /** Preset expressions from the face's blendshapes (only with a face). */
  expressions: Partial<Record<ExpressionPreset, number>>;
  /** lookAt (degrees; yaw + = model's left, pitch + = up), only with a face. */
  look?: { yaw: number; pitch: number };
  /** Hands as assigned to the person's sides. */
  hands: Partial<Record<Side, number>>;
  warnings: string[];
}

/** Rotation taking the frame (r1, r2) to (o1, o2): r1 -> o1 exactly, r2 as close as possible. */
export function frameRotation(r1: Vec3, r2: Vec3, o1: Vec3, o2: Vec3): Quat {
  const basis = (a: Vec3, b: Vec3) => {
    const e1 = normalize(a);
    const e2 = normalize(sub(b, scale(e1, dot(b, e1))));
    return mat3FromColumns(e1, e2, cross(e1, e2));
  };
  return quatFromMat3(mat3Mul(basis(o1, o2), mat3Transpose(basis(r1, r2))));
}

/** The part of `v` perpendicular to `axis`, if it is far enough from it to set a direction. */
function perpendicular(v: Vec3 | undefined, axis: Vec3): Vec3 | undefined {
  if (!v) return undefined;
  const a = normalize(axis);
  const p = sub(v, scale(a, dot(v, a)));
  const l = length(v);
  return l > 0 && length(p) / l >= MIN_REF_SIN ? p : undefined;
}

/** Assign the detected hands to the person's sides: the nearer pose wrist in the image, else MediaPipe's handedness. */
export function assignHands(det: Detection): Partial<Record<Side, number>> {
  const out: Partial<Record<Side, number>> = {};
  const img = det.pose?.image;
  const pairs: Array<[number, Side, number]> = [];
  det.hands.forEach((h, i) => {
    for (const s of SIDES) {
      const wrist = img?.[SIDE_LM[s].wr];
      if (wrist && h.image[0]) pairs.push([dist2(wrist, h.image[0]), s, i]);
    }
  });
  const used = new Set<number>();
  for (const [, s, i] of pairs.sort((a, b) => a[0] - b[0])) {
    if (out[s] !== undefined || used.has(i)) continue;
    out[s] = i;
    used.add(i);
  }
  det.hands.forEach((h, i) => {
    if (!used.has(i) && h.handedness && out[h.handedness] === undefined) out[h.handedness] = i;
  });
  return out;
}

/** A clamp by more than this (degrees) is reported. */
export const CLAMP_WARN_DEG = 5;

class Fitter {
  readonly world = new Map<string, Quat>();
  readonly muscles: Record<string, number> = {};
  /** Muscles clamped by more than CLAMP_WARN_DEG (in the order met). */
  readonly clamped: Array<{ name: string; wantedDeg: number; deg: number }> = [];
  constructor(readonly input: FitInput) {}

  private clamp(name: string, v: number, lim: MuscleLimit): number {
    const c = clampDeg(v, lim);
    if (Math.abs(v - c) > CLAMP_WARN_DEG) this.clamped.push({ name, wantedDeg: v, deg: c });
    return c;
  }

  rest(bone: string): Vec3 {
    const p = this.input.rest.get(bone);
    if (!p) throw new Error(`no rest position for ${bone}`);
    return p;
  }
  restDir(from: string, to: string): Vec3 {
    return normalize(sub(this.rest(to), this.rest(from)));
  }
  parentWorld(bone: string): Quat {
    const p = PARENT[bone];
    return (p && this.world.get(p)) || (p ? this.parentWorld(p) : QUAT_IDENTITY);
  }
  /** Set a bone's local rotation as near as its (enabled, clamped) muscles can. Returns the muscles clamped (any amount). */
  setLocal(bone: string, q: Quat): string[] {
    const clamped: string[] = [];
    const def = this.input.profile.boneMap.get(bone);
    let actual: Quat = QUAT_IDENTITY;
    if (def) {
      const { values } = decomposeBone(def, q);
      const kept: Record<string, number> = {};
      for (const m of def.muscles) {
        const lim = this.input.limits.get(m.name);
        const v = values[m.name] ?? 0;
        if (!lim) continue;
        const c = this.clamp(m.name, v, lim);
        if (c !== v) clamped.push(m.name);
        kept[m.name] = c;
        if (Math.abs(c) >= 0.05) this.muscles[m.name] = Math.round(c * 10) / 10;
      }
      actual = boneRotation(def, kept);
    }
    this.world.set(bone, quatMul(this.parentWorld(bone), actual));
    return clamped;
  }
  setWorld(bone: string, q: Quat): string[] {
    return this.setLocal(bone, quatMul(quatConjugate(this.parentWorld(bone)), q));
  }
  /**
   * Point a bone: its rest direction to `dir`; with a reference (rest `restRef`, seen `ref`) the roll
   * follows it, else the shortest swing from the parent's frame.
   */
  aim(bone: string, restDir: Vec3, dir: Vec3, restRef?: Vec3, ref?: Vec3): string[] {
    if (restRef && ref) return this.setWorld(bone, frameRotation(restDir, restRef, dir, ref));
    return this.setLocal(bone, quatFromTo(restDir, quatRotate(quatConjugate(this.parentWorld(bone)), dir)));
  }

  /**
   * Give the `to` side's bones the `from` side's muscle values (same values = mirror pose), clamped to the
   * `to` side's limits. `bones`: names without the side, parents first.
   */
  mirror(from: Side, to: Side, bones: readonly string[]) {
    for (const name of bones) {
      const def = this.input.profile.boneMap.get(`${to}${name}`);
      if (!def) continue;
      const kept: Record<string, number> = {};
      for (const m of def.muscles) {
        const lim = this.input.limits.get(m.name);
        const v = this.muscles[`${from}${m.name.slice(to.length)}`];
        if (!lim || v === undefined) continue;
        const c = this.clamp(m.name, v, lim);
        kept[m.name] = c;
        if (Math.abs(c) >= 0.05) this.muscles[m.name] = c;
      }
      this.world.set(def.bone, quatMul(this.parentWorld(def.bone), boneRotation(def, kept)));
    }
  }
  /** World position of a bone head by forward kinematics from the hips at `hips`. */
  position(bone: string, hips: Vec3): Vec3 {
    const p = PARENT[bone];
    if (!p) return hips;
    const parentPos = this.position(p, hips);
    return add(parentPos, quatRotate(this.parentWorld(bone), sub(this.rest(bone), this.rest(p))));
  }
}

/** Fit the pose, expressions and lookAt of a box man whose T-Pose is `input.rest`. */
export function fitPose(det: Detection, input: FitInput): FitResult {
  const pose = det.pose;
  if (!pose) throw new Error("no person found in the image");
  const warnings: string[] = [];
  const f = new Fitter(input);
  const w = (i: number) => toSpec(pose.world[i]!);
  const seen = (...idx: number[]) => idx.every((i) => (pose.visibility[i] ?? 0) >= MIN_VISIBILITY);
  const L = SIDE_LM.left, R = SIDE_LM.right;
  const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];

  // hips (root) and trunk: the hip line and the shoulder line, both with the trunk's up
  const up = sub(mid(w(L.sh), w(R.sh)), mid(w(L.hip), w(R.hip)));
  const hipsRot = frameRotation(X, Y, sub(w(L.hip), w(R.hip)), up);
  f.world.set("hips", hipsRot);
  const shouldersRot = frameRotation(X, Y, sub(w(L.sh), w(R.sh)), up);
  const trunk = quatMul(quatConjugate(hipsRot), shouldersRot);
  for (const [bone, share] of TRUNK_SHARE) f.setWorld(bone, quatMul(hipsRot, quatPow(trunk, share)));

  // neck and head: the face's rotation, else the ears and the nose
  const hands = assignHands(det);
  let headRot: Quat | undefined;
  const earLine = seen(L_EAR, R_EAR) ? sub(w(L_EAR), w(R_EAR)) : undefined;
  const m = det.face?.matrix;
  if (m && m.length >= 16) {
    const col = (j: number): Vec3 => normalize([m[j * 4]!, m[j * 4 + 1]!, m[j * 4 + 2]!]);
    const rot = mat3FromColumns(col(0), col(1), col(2));
    // the face's +X must be the person's left (the ears' line) when the ears are visible
    if (!earLine || dot([rot[0][0], rot[1][0], rot[2][0]], earLine) > 0) headRot = quatFromMat3(rot);
    else warnings.push("顔の向きが耳の位置と合わないので、耳と鼻から頭の向きを決めました");
  }
  if (!headRot && earLine && seen(NOSE)) {
    const nose = sub(w(NOSE), mid(w(L_EAR), w(R_EAR)));
    headRot = frameRotation(X, NOSE_FROM_EARS, earLine, nose);
  }
  if (headRot) {
    const ucRot = f.world.get("upperChest")!;
    const rel = quatMul(quatConjugate(ucRot), headRot);
    f.setWorld("neck", quatMul(ucRot, quatPow(rel, 0.5)));
    f.setWorld("head", headRot);
  } else {
    warnings.push("顔も耳も見えないので、首と頭は動かしません");
  }

  // arms
  const armsSeen = SIDES.filter((s) => seen(SIDE_LM[s].sh, SIDE_LM[s].el, SIDE_LM[s].wr));
  for (const s of armsSeen) {
    const lm = SIDE_LM[s];
    const b = (name: string) => `${s}${name}`;
    const hi = hands[s];
    const hand = hi === undefined ? undefined : det.hands[hi]!.world.map(toSpec);
    const upper = sub(w(lm.el), w(lm.sh));
    const fore = sub(w(lm.wr), w(lm.el));
    // upperArm: the elbow bends forward (+Z) in the T-Pose's frame
    f.aim(b("UpperArm"), f.restDir(b("UpperArm"), b("LowerArm")), upper, Z, perpendicular(fore, upper));
    // across the palm (index -> little knuckles reversed): +Z in the T-Pose
    const restAcross = f.restDir(b("LittleProximal"), b("IndexProximal"));
    const across = hand
      ? sub(hand[5]!, hand[17]!)
      : seen(lm.index, lm.pinky)
        ? sub(w(lm.index), w(lm.pinky))
        : undefined;
    const palm = hand
      ? sub(hand[9]!, hand[0]!)
      : seen(lm.index, lm.pinky)
        ? sub(mid(w(lm.index), w(lm.pinky)), w(lm.wr))
        : undefined;
    const restPalm = f.restDir(b("Hand"), b("MiddleProximal"));
    const palmRef = palm && perpendicular(across, palm);
    const handRot = palm && palmRef ? frameRotation(restPalm, restAcross, palm, palmRef) : undefined;
    // lowerArm: the hand's muscles (flexion about ∓Z, deviation about ∓Y) keep the hand's T-Pose Y axis in the
    // forearm's XY plane, so the forearm's roll is the one that puts it there
    const restFore = f.restDir(b("LowerArm"), b("Hand"));
    const handY = handRot && quatRotate(handRot, Y);
    const foreClamped = f.aim(b("LowerArm"), restFore, fore, cross(restFore, Y), handY && perpendicular(cross(fore, handY), fore));
    // the hand cannot roll (flexion and deviation only): when the forearm's twist was cut by its limit, the
    // hand only points where the palm points instead of chasing the rest of the roll
    if (palm && handRot) {
      if (foreClamped.includes(`${b("LowerArm")}.twist`)) f.aim(b("Hand"), restPalm, palm);
      else f.setWorld(b("Hand"), handRot);
    }
    if (!hand) continue;
    for (const [finger, segs, idx] of FINGER_LM) {
      segs.forEach((seg, i) => {
        const bone = b(finger + seg);
        // the last segment continues the one before it
        const restDir =
          i + 1 < segs.length ? f.restDir(bone, b(finger + segs[i + 1]!)) : f.restDir(b(finger + segs[i - 1]!), bone);
        f.aim(bone, restDir, sub(hand[idx[i + 1]!]!, hand[idx[i]!]!));
      });
    }
  }

  mirrorUnseen(f, armsSeen, "腕", ARM_BONES, warnings);

  // legs
  const legsSeen = SIDES.filter((s) => seen(SIDE_LM[s].hip, SIDE_LM[s].knee, SIDE_LM[s].ank));
  for (const s of legsSeen) {
    const lm = SIDE_LM[s];
    const b = (name: string) => `${s}${name}`;
    const thigh = sub(w(lm.knee), w(lm.hip));
    const shin = sub(w(lm.ank), w(lm.knee));
    const footSeen = seen(lm.heel, lm.foot);
    const toe = footSeen ? sub(w(lm.foot), w(lm.heel)) : undefined;
    // the knee bends backward: forward is the shin's bend reversed, else the foot's direction
    const bend = perpendicular(shin, thigh);
    f.aim(b("UpperLeg"), f.restDir(b("UpperLeg"), b("LowerLeg")), thigh, Z, bend ? scale(bend, -1) : perpendicular(toe, thigh));
    f.aim(b("LowerLeg"), f.restDir(b("LowerLeg"), b("Foot")), shin, Z, perpendicular(toe, shin));
    if (footSeen) {
      // to the toe tip: the Toes box ends half a foot-to-toes span ahead (boxman/README.md §3)
      const footToToes = sub(f.rest(b("Toes")), f.rest(b("Foot")));
      const restTip = add(footToToes, [0, 0, footToToes[2] / 2]);
      f.aim(b("Foot"), normalize(restTip), sub(w(lm.foot), w(lm.ank)));
    }
  }
  mirrorUnseen(f, legsSeen, "脚", LEG_BONES, warnings);
  // stand on the lowest foot (legs in the T-Pose when neither is seen)
  let lowest: number | undefined;
  if (legsSeen.length) {
    for (const s of SIDES)
      for (const bone of [`${s}Foot`, `${s}Toes`]) {
        const y = f.position(bone, f.rest("hips"))[1] - f.rest(bone)[1];
        lowest = lowest === undefined ? y : Math.min(lowest, y);
      }
  }
  const restHips = f.rest("hips");
  const root = { position: [0, restHips[1] - (lowest ?? 0), 0] as Vec3, rotation: hipsRot };

  const { expressions, look } = det.face ? faceExpressions(det.face.blendshapes) : { expressions: {}, look: undefined };
  for (const c of f.clamped) warnings.push(`${c.name}: ${c.wantedDeg.toFixed(0)}° → ${c.deg.toFixed(0)}°（可動域でクランプ）`);
  return { muscles: f.muscles, root, expressions, ...(look ? { look } : {}), hands, warnings };
}

// --- expressions and lookAt (§7.3) ---

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Preset expressions and lookAt from the face's blendshapes. */
export function faceExpressions(bs: Readonly<Record<string, number>>): {
  expressions: Partial<Record<ExpressionPreset, number>>;
  look: { yaw: number; pitch: number };
} {
  const g = (name: string) => bs[name] ?? 0;
  const both = (name: string) => (g(`${name}Left`) + g(`${name}Right`)) / 2;
  const e: Partial<Record<ExpressionPreset, number>> = {
    blinkLeft: g("eyeBlinkLeft"),
    blinkRight: g("eyeBlinkRight"),
    aa: g("jawOpen"),
    oh: g("mouthFunnel"),
    ou: g("mouthPucker"),
    ee: both("mouthStretch"),
    happy: both("mouthSmile"),
    sad: both("mouthFrown"),
    angry: both("browDown"),
    surprised: (g("browInnerUp") + both("eyeWide")) / 2,
  };
  const expressions: Partial<Record<ExpressionPreset, number>> = {};
  for (const [k, v] of Object.entries(e) as Array<[ExpressionPreset, number]>) {
    const c = Math.round(clamp01(v) * 100) / 100;
    if (c > 0) expressions[k] = c;
  }
  // the left eye looking out and the right eye looking in both turn to the person's left (+yaw)
  const yaw = ((g("eyeLookOutLeft") - g("eyeLookInLeft") + g("eyeLookInRight") - g("eyeLookOutRight")) / 2) * LOOK_GAIN_DEG;
  const pitch = ((both("eyeLookUp") - both("eyeLookDown")) * LOOK_GAIN_DEG);
  return { expressions, look: { yaw: Math.round(yaw), pitch: Math.round(pitch) } };
}
