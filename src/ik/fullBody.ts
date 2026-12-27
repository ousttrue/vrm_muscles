// Full-body IK on the muscles (posing/README.md §2). Pure math, no three.js.
//
// A muscle is one axis with one angle, so the muscles themselves are the unknowns: a damped least-squares solve over
// all of them at once (and the hips), each kept within its limits. The result is a pose the notation
// can write as it is; nothing is decomposed or lost.
import { isInParts, parentOf } from "../muscles/hierarchy";
import { add, cross, DEG2RAD, dot, normalize, scale, quatConjugate, quatFromAxisAngleRad, quatMul, quatNormalize, quatRotate, RAD2DEG, sub, type Quat, type Vec3 } from "../muscles/math";
import type { MuscleLimit, Profile } from "../muscles/profile";

interface Joint {
  bone: string;
  /** Index of the nearest ancestor in the rig; -1: hips. */
  parent: number;
  /** From the parent's head, T-Pose (m). */
  offset: Vec3;
  muscles: Array<{ name: string; axis: Vec3; index: number }>;
}

export interface IkRig {
  joints: Joint[];
  /** Per muscle (the unknowns). */
  names: string[];
  minRad: number[];
  maxRad: number[];
  stiffness: number[];
}

export interface IkState {
  muscles: Readonly<Record<string, number>>;
  /** hips, world. */
  position: Vec3;
  rotation: Quat;
}

export interface IkTarget {
  bone: string;
  /** World position of the bone's head. */
  position: Vec3;
  /** World rotation to hold, if any (weaker than the position). */
  rotation?: Quat;
  weight: number;
}

/** Pole target: the elbow / knee points at it, about the line from the shoulder / hip joint to the hand / foot. */
export interface IkPole {
  /** LowerArm / LowerLeg. */
  bone: string;
  /** World. */
  position: Vec3;
}

export interface BoneTransform {
  position: Vec3;
  rotation: Quat;
}

/** How much a muscle resists: the limbs move first, then the trunk. */
function stiffnessOf(bone: string, movement: string): number {
  if (/^(spine|chest|upperChest)$/.test(bone)) return 6;
  if (/^(neck|head)$/.test(bone)) return 3;
  if (/Shoulder$/.test(bone)) return 5;
  return movement === "twist" ? 2 : 1;
}
/** Of the hips: position (x, y, z; per m²) and rotation (about world x, y, z), against rad² of the muscles. */
const ROOT_STIFFNESS = [8, 8, 8, 8, 8, 8];
/** Rest pull of the hips. Sideways and back / forth much stronger than down: the body stays over its feet. */
const ROOT_PULL = [4e-3, 5e-5, 4e-3, 4e-4, 4e-4, 4e-4];
/** Levenberg-Marquardt damping: raised when a step makes things worse, lowered when it helps. */
const DAMPING = { start: 1e-3, min: 1e-5, max: 10 };
/** Pull toward the pose the drag started from: undoes what the targets no longer ask for. */
const REST_PULL = 3e-5;
/** Small: when the ankle is at its limit the heel lifts, the foot does not slide. */
const ROTATION_WEIGHT = 0.004;
/** Of a pole: per rad², against m² of the positions. More than what holds a pinned foot flat: a straight leg turns with it. */
const POLE_WEIGHT = 0.1;
/** A pole nearer than this (m) to the line of its limb says less and less about the direction. */
const POLE_FADE = 0.05;
const MAX_STEP_RAD = 0.4;
/** A straight limb cannot shorten to first order: start it bent by this much. */
const SEED_RAD = 8 * DEG2RAD;

/** The bones with muscles, without the fingers. `rest`: T-Pose world position of the bone heads (hips included). */
export function buildIkRig(profile: Profile, limits: ReadonlyMap<string, MuscleLimit>, rest: ReadonlyMap<string, Vec3>): IkRig {
  const rig: IkRig = { joints: [], names: [], minRad: [], maxRad: [], stiffness: [] };
  const indexOf = new Map<string, number>([["hips", -1]]);
  for (const b of profile.bones) {
    const head = rest.get(b.bone);
    if (!head || isInParts(b.bone, ["leftHand", "rightHand"])) continue;
    let p = parentOf(b.bone);
    while (p !== undefined && !(indexOf.has(p) && rest.has(p))) p = parentOf(p);
    if (p === undefined) continue;
    indexOf.set(b.bone, rig.joints.length);
    const joint: Joint = { bone: b.bone, parent: indexOf.get(p)!, offset: sub(head, rest.get(p)!), muscles: [] };
    for (const m of b.muscles) {
      const lim = limits.get(m.name);
      if (!lim) continue; // disabled: always 0°
      joint.muscles.push({ name: m.name, axis: m.axis, index: rig.names.length });
      rig.names.push(m.name);
      rig.minRad.push(lim.minDeg * DEG2RAD);
      rig.maxRad.push(lim.maxDeg * DEG2RAD);
      rig.stiffness.push(stiffnessOf(b.bone, m.movement));
    }
    rig.joints.push(joint);
  }
  return rig;
}

interface Fk {
  bones: BoneTransform[];
  /** World axis per muscle. */
  axes: Vec3[];
}

function forward(rig: IkRig, th: readonly number[], position: Vec3, rotation: Quat): Fk {
  const bones: BoneTransform[] = [];
  const axes: Vec3[] = [];
  for (const j of rig.joints) {
    const p = j.parent < 0 ? { position, rotation } : bones[j.parent]!;
    let q = p.rotation;
    for (const m of j.muscles) {
      axes[m.index] = quatRotate(q, m.axis);
      q = quatMul(q, quatFromAxisAngleRad(m.axis, th[m.index]!));
    }
    bones.push({ position: add(p.position, quatRotate(p.rotation, j.offset)), rotation: q });
  }
  return { bones, axes };
}

const angles = (rig: IkRig, muscles: IkState["muscles"]) => rig.names.map((n) => (muscles[n] ?? 0) * DEG2RAD);

/** World transform of every bone of the rig (hips included). */
export function ikBones(rig: IkRig, s: IkState): Map<string, BoneTransform> {
  const { bones } = forward(rig, angles(rig, s.muscles), s.position, s.rotation);
  return new Map([["hips", { position: s.position, rotation: s.rotation }], ...rig.joints.map((j, i) => [j.bone, bones[i]!] as const)]);
}

/** Rotation vector (rad) that takes `from` to `to`, in world. */
function rotationError(from: Quat, to: Quat): Vec3 {
  let q = quatNormalize(quatMul(to, quatConjugate(from)));
  if (q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
  const v = Math.hypot(q[0], q[1], q[2]);
  const k = v < 1e-9 ? 2 : (2 * Math.atan2(v, q[3])) / v;
  return [q[0] * k, q[1] * k, q[2] * k];
}

/** Solve the symmetric positive definite A x = b (Cholesky; A is overwritten). */
function solveSpd(A: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    const Ai = A[i]!;
    for (let j = 0; j <= i; j++) {
      const Aj = A[j]!;
      let s = Ai[j]!;
      for (let k = 0; k < j; k++) s -= Ai[k]! * Aj[k]!;
      Ai[j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / Aj[j]!;
    }
  }
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i]! -= A[i]![k]! * x[k]!;
    x[i]! /= A[i]![i]!;
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i]! -= A[k]![i]! * x[k]!;
    x[i]! /= A[i]![i]!;
  }
  return x;
}

const WORLD_AXES: readonly Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

const LIMBS = (["left", "right"] as const).flatMap((s) => [
  { root: `${s}UpperArm`, mid: `${s}LowerArm`, end: `${s}Hand` },
  { root: `${s}UpperLeg`, mid: `${s}LowerLeg`, end: `${s}Foot` },
]);

interface LimbIndex {
  root: number;
  mid: number;
  end: number;
  /** The muscle that bends the elbow / knee. */
  flexion: number;
}
function limbIndex(rig: IkRig, mid: string): LimbIndex | undefined {
  const l = LIMBS.find((x) => x.mid === mid);
  if (!l) return undefined;
  const at = (bone: string) => rig.joints.findIndex((j) => j.bone === bone);
  const [root, m, end] = [at(l.root), at(l.mid), at(l.end)];
  const flexion = rig.joints[m]?.muscles.find((x) => x.name.endsWith(".flexion"))?.index;
  return root < 0 || end < 0 || flexion === undefined ? undefined : { root, mid: m, end, flexion };
}

/**
 * Where the elbow / knee points: away from where bending takes the hand / foot, square to the line root - end. From the
 * bending axis, not the joint's position, so that a straight limb has a direction too.
 */
function bendVector(root: Vec3, mid: Vec3, end: Vec3, hinge: Vec3): Vec3 {
  const n = normalize(sub(end, root));
  const d = cross(sub(end, mid), hinge);
  return sub(d, scale(n, dot(n, d)));
}
/**
 * Angle (rad) from the pole to where the joint points, about the line root - end. 0: it points at the pole.
 * Levels off at 1: a pole out of reach does not pull the hand / foot away.
 */
function poleError(root: Vec3, mid: Vec3, end: Vec3, hinge: Vec3, pole: Vec3): number {
  const n = normalize(sub(end, root));
  const d = bendVector(root, mid, end, hinge);
  const r = sub(pole, root);
  const p = sub(r, scale(n, dot(n, r)));
  const angle = Math.atan2(dot(n, cross(p, d)), dot(p, d));
  return (angle / Math.hypot(1, angle)) * Math.min(1, Math.hypot(...p) / POLE_FADE);
}
/** World direction (unit) in which the elbow (LowerArm) / knee (LowerLeg) points. */
export function bendDirection(rig: IkRig, s: IkState, mid: string): Vec3 | undefined {
  const l = limbIndex(rig, mid);
  if (!l) return undefined;
  const { bones, axes } = forward(rig, angles(rig, s.muscles), s.position, s.rotation);
  return normalize(bendVector(bones[l.root]!.position, bones[l.mid]!.position, bones[l.end]!.position, axes[l.flexion]!));
}

/** Bend the straight elbows / knees whose target is nearer than the limb is long. */
function seedLimbs(rig: IkRig, th: number[], fk: Fk, targets: readonly IkTarget[]) {
  const at = (bone: string) => rig.joints.findIndex((j) => j.bone === bone);
  for (const l of LIMBS) {
    const t = targets.find((x) => x.bone === l.end);
    const [r, m, e] = [at(l.root), at(l.mid), at(l.end)];
    if (!t || r < 0 || m < 0 || e < 0) continue;
    const flex = rig.joints[m]!.muscles.find((x) => x.name.endsWith(".flexion"));
    if (!flex || th[flex.index]! >= SEED_RAD / 4) continue;
    const len = Math.hypot(...rig.joints[m]!.offset) + Math.hypot(...rig.joints[e]!.offset);
    if (Math.hypot(...sub(t.position, fk.bones[r]!.position)) < len * 0.998) th[flex.index] = Math.min(SEED_RAD, rig.maxRad[flex.index]!);
  }
}

export interface IkOptions {
  /** The hips may move and turn too. */
  moveRoot: boolean;
  /** The pose to stay near: the one at the start of the drag. */
  rest: IkState;
  poles?: readonly IkPole[];
  iterations?: number;
}

/** Move `state` toward the targets. Muscles outside the rig (fingers) are kept. Angles are rounded to 0.01°. */
export function solveFullBody(rig: IkRig, state: IkState, targets: readonly IkTarget[], opt: IkOptions): IkState {
  const nm = rig.names.length;
  const n = nm + (opt.moveRoot ? 6 : 0);
  let th = angles(rig, state.muscles).map((v, i) => Math.min(rig.maxRad[i]!, Math.max(rig.minRad[i]!, v)));
  const th0 = angles(rig, opt.rest.muscles);
  let { position, rotation } = state;
  /** What is left to the rest pose, per hips unknown. */
  const rootRest = (position: Vec3, rotation: Quat) => [...sub(opt.rest.position, position), ...rotationError(rotation, opt.rest.rotation)];
  const jointOf = new Map(rig.joints.map((j, i) => [j.bone, i]));
  const chains = targets.map((t) => {
    const chain: number[] = [];
    for (let i = jointOf.get(t.bone) ?? -1; i >= 0; i = rig.joints[i]!.parent) chain.push(i);
    return chain;
  });
  const poles = (opt.poles ?? []).flatMap((p) => {
    const limb = limbIndex(rig, p.bone);
    return limb ? [{ ...p, limb }] : [];
  });
  const poleGap = (fk: Fk, { limb: l, position }: (typeof poles)[number]) =>
    poleError(fk.bones[l.root]!.position, fk.bones[l.mid]!.position, fk.bones[l.end]!.position, fk.axes[l.flexion]!, position);
  seedLimbs(rig, th, forward(rig, th, position, rotation), targets);

  /** What the solve makes small: the targets' errors and the distance from the rest pose. */
  const cost = (fk: Fk, th: readonly number[], position: Vec3, rotation: Quat) => {
    let c = 0;
    targets.forEach((t, ti) => {
      const end = fk.bones[chains[ti]![0] ?? -1];
      if (!end) return;
      const sq = (v: Vec3) => v[0] ** 2 + v[1] ** 2 + v[2] ** 2;
      c += t.weight * (sq(sub(t.position, end.position)) + (t.rotation ? ROTATION_WEIGHT * sq(rotationError(end.rotation, t.rotation)) : 0));
    });
    for (const p of poles) c += POLE_WEIGHT * poleGap(fk, p) ** 2;
    for (let i = 0; i < nm; i++) c += REST_PULL * rig.stiffness[i]! * (th[i]! - th0[i]!) ** 2;
    if (opt.moveRoot) rootRest(position, rotation).forEach((v, i) => (c += ROOT_PULL[i]! * v ** 2));
    return c;
  };
  let damping = DAMPING.start;

  for (let iter = 0; iter < (opt.iterations ?? 20); iter++) {
    const fk = forward(rig, th, position, rotation);
    const rootGap = rootRest(position, rotation);
    const A = Array.from({ length: n }, () => new Float64Array(n));
    const b = new Float64Array(n);
    const addRow = (row: Array<[number, number]>, err: number, w: number) => {
      for (const [i, vi] of row) {
        b[i]! += w * vi * err;
        for (const [j, vj] of row) A[i]![j]! += w * vi * vj;
      }
    };
    targets.forEach((t, ti) => {
      const chain = chains[ti]!;
      if (!chain.length) return;
      const end = fk.bones[chain[0]!]!;
      const ePos = sub(t.position, end.position);
      const eRot = t.rotation && rotationError(end.rotation, t.rotation);
      const pos: Array<Array<[number, number]>> = [[], [], []];
      const rot: Array<Array<[number, number]>> = [[], [], []];
      chain.forEach((ji, k) => {
        const arm = sub(end.position, fk.bones[ji]!.position);
        for (const m of rig.joints[ji]!.muscles) {
          const a = fk.axes[m.index]!;
          const c = cross(a, arm);
          for (let d = 0; d < 3; d++) {
            if (k > 0) pos[d]!.push([m.index, c[d]!]); // a bone's own muscles do not move its head
            if (eRot) rot[d]!.push([m.index, a[d]!]);
          }
        }
      });
      if (opt.moveRoot) {
        const arm = sub(end.position, position);
        WORLD_AXES.forEach((a, k) => {
          const c = cross(a, arm);
          pos[k]!.push([nm + k, 1]);
          for (let d = 0; d < 3; d++) pos[d]!.push([nm + 3 + k, c[d]!]);
          rot[k]!.push([nm + 3 + k, 1]);
        });
      }
      for (let d = 0; d < 3; d++) {
        addRow(pos[d]!, ePos[d]!, t.weight);
        if (eRot) addRow(rot[d]!, eRot[d]!, t.weight * ROTATION_WEIGHT);
      }
    });
    // A pole turns its own limb only (not the trunk or the hips): how its error changes with each muscle there
    for (const p of poles) {
      const { root, mid, end, flexion } = p.limb;
      const [r, m, e] = [fk.bones[root]!.position, fk.bones[mid]!.position, fk.bones[end]!.position];
      const hinge = fk.axes[flexion]!;
      const now = poleGap(fk, p);
      const row: Array<[number, number]> = [];
      const H = 1e-5;
      for (const ji of [root, mid]) {
        for (const { index } of rig.joints[ji]!.muscles) {
          const a = scale(fk.axes[index]!, H);
          const turn = (x: Vec3) => add(x, cross(a, sub(x, fk.bones[ji]!.position)));
          const next = ji === root ? poleError(r, turn(m), turn(e), add(hinge, cross(a, hinge)), p.position) : poleError(r, m, turn(e), hinge, p.position);
          // half a turn away the sign flips: no slope there
          row.push([index, Math.abs(next - now) < 0.1 ? (next - now) / H : 0]);
        }
      }
      addRow(row, -now, POLE_WEIGHT);
    }
    for (let i = 0; i < n; i++) {
      const s = i < nm ? rig.stiffness[i]! : ROOT_STIFFNESS[i - nm]!;
      const pull = i < nm ? REST_PULL * s : ROOT_PULL[i - nm]!;
      A[i]![i]! += damping * s + pull;
      b[i]! += pull * (i < nm ? th0[i]! - th[i]! : rootGap[i - nm]!);
    }

    // Muscles that would leave their range are put on the limit, and the others solved again to make up for it
    const fixed = new Map<number, number>();
    let d = new Float64Array(n);
    for (let pass = 0; pass < 6; pass++) {
      const free = Array.from({ length: n }, (_, i) => i).filter((i) => !fixed.has(i));
      const x = solveSpd(
        free.map((i) => Float64Array.from(free, (j) => A[i]![j]!)),
        Float64Array.from(free, (i) => b[i]! - [...fixed].reduce((s, [j, v]) => s + A[i]![j]! * v, 0)),
      );
      d = new Float64Array(n);
      for (const [i, v] of fixed) d[i] = v;
      free.forEach((i, k) => (d[i] = x[k]!));
      let added = false;
      for (const i of free) {
        if (i >= nm) continue;
        const lim = d[i]! + th[i]! > rig.maxRad[i]! + 1e-9 ? rig.maxRad[i]! : d[i]! + th[i]! < rig.minRad[i]! - 1e-9 ? rig.minRad[i]! : undefined;
        if (lim === undefined) continue;
        fixed.set(i, lim - th[i]!);
        added = true;
      }
      if (!added) break;
    }
    const largest = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const k = largest > MAX_STEP_RAD ? MAX_STEP_RAD / largest : 1;
    const nextTh = th.map((v, i) => Math.min(rig.maxRad[i]!, Math.max(rig.minRad[i]!, v + d[i]! * k)));
    let [nextPosition, nextRotation] = [position, rotation];
    if (opt.moveRoot) {
      const at = (i: number) => d[nm + i]! * k;
      nextPosition = add(position, [at(0), at(1), at(2)]);
      const turn = Math.hypot(at(3), at(4), at(5));
      if (turn > 1e-9) nextRotation = quatNormalize(quatMul(quatFromAxisAngleRad([at(3) / turn, at(4) / turn, at(5) / turn], turn), rotation));
    }
    if (cost(forward(rig, nextTh, nextPosition, nextRotation), nextTh, nextPosition, nextRotation) > cost(fk, th, position, rotation)) {
      damping *= 8;
      if (damping > DAMPING.max) break;
      continue;
    }
    damping = Math.max(DAMPING.min, damping / 4);
    th = nextTh;
    position = nextPosition;
    rotation = nextRotation;
    if (largest < 1e-5) break;
  }

  const muscles: Record<string, number> = { ...state.muscles };
  rig.names.forEach((name, i) => {
    // toward 0, so that rounding never leaves the range
    const deg = Math.trunc(th[i]! * RAD2DEG * 100 + Math.sign(th[i]!) * 1e-6) / 100;
    if (deg !== 0) muscles[name] = deg;
    else delete muscles[name];
  });
  return { muscles, position: [round4(position[0]), round4(position[1]), round4(position[2])], rotation: rotation.map((v) => Math.round(v * 1e6) / 1e6) as unknown as Quat };
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
