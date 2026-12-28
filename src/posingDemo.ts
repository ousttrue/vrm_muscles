import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { copySide, isInParts, lowerarmTwistProfile as profile, partBones, type PosePart, type Quat, type Vec3 } from "./muscles";
import { cutParts, mergePose, mirrorPose, parsePoseDocument, parsePoseText, serializePoseText, type Diagnostic, type FullPose, type ParseResult, type PoseContext, type PoseRoot } from "./pose";
import { applyPose, setTwistConstraint } from "./vrm/model";
import { boneHeadPositions, boxmanBodyScale, boxmanParamsFromBody, createBoxman, halfWidth, type BoxmanModel } from "./vrm/boxman";
import type { ExpressionPreset } from "./vrm/boxmanFace";
import { bendDirection, buildIkRig, ikBones, solveFullBody, type BoneTransform, type IkPole, type IkRig, type IkState, type IkTarget } from "./ik/fullBody";
import { addNormalized, curlMuscles, FINGERS, spreadMuscle, tipBone, type Finger, type Side } from "./ik/fingers";
import { boneFrame, poleFrame } from "./ik/moveFrame";
import { PointHandles, type PointDrag, type PointHandle } from "./gizmo/pointHandles";
import { MuscleGizmo } from "./gizmo/muscleGizmo";
import { RootGizmo } from "./gizmo/rootGizmo";
import { PRESETS } from "./ui/presets";
import { boneLabel } from "./ui/ja";
import { ViewGizmo } from "./ui/viewGizmo";
import { acceptFile, downloadText, isPoseFile } from "./ui/poseFile";

/**
 * Posing demo (posing/README.md): rigs for posing the box man. Full body (FBIK), sitting (a chair, the hips fixed on
 * it, IK on the legs) and hands (each finger, or all of them, by one handle). All of them write muscles.
 * The body is the lowerarm_twist one, with VRMC_node_constraint always on.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = $("viewport");
const poseText = $<HTMLTextAreaElement>("pose-text");
const info = $("selected-bone");

// --- three.js scene (same setup as the other demos) ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(import.meta.env.DEV ? 0x3a2f45 : 0x303236);
const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 100);
camera.position.set(1.2, 1.4, 3.6);
const controls = new OrbitControls(camera, renderer.domElement);
// Left button is reserved for the handles; middle = pan, right = rotate, wheel = zoom.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.target.set(0, 0.85, 0);
controls.update();
const viewGizmo = new ViewGizmo({ camera, controls, viewport });
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
const light = new THREE.DirectionalLight(0xffffff, 1.5);
light.position.set(1, 2, 3);
scene.add(light);
scene.add(new THREE.GridHelper(4, 8, 0x666666, 0x444444));

function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();

// --- state: one pose document; the box man, the text and the rigs are derived from it ---
type Mode = "full" | "sit" | "hand";
let mode: Mode = "full";
let pose: FullPose = { profile: profile.id, muscles: {} };
/** What an edited text is laid over: the pose before the edit. */
let editBase = pose;
let shape = boxmanParamsFromBody({});
let model: BoxmanModel;
let rest: Map<string, Vec3>;
let rig: IkRig;
function build() {
  model = createBoxman(profile, shape.params);
  // The body has the LowerArmTwist bone, always driven as VRMC_node_constraint does: the twist is a muscle of the
  // hand (its control profile), and the roll constraint carries it to the forearm.
  setTwistConstraint(model, profile, true);
  rest = boneHeadPositions(model);
  rig = buildIkRig(model.effective.profile, model.effective.limits, rest);
  scene.add(model.scene);
}
build();
const ctx = (): PoseContext => ({ profile, limits: model.effective.limits });
const bodyScale = () => boxmanBodyScale(shape.params.height, shape.params.heads);

function showDiagnostics(list: readonly Diagnostic[]) {
  $("diagnostics").replaceChildren(
    ...list.map((d) => {
      const li = document.createElement("li");
      li.className = d.severity;
      li.textContent = `${d.severity === "error" ? "エラー" : "警告"} ${d.line !== undefined ? `L${d.line}: ` : ""}${d.message}`;
      return li;
    }),
  );
}

/** Pole targets kept where they are (world), by elbow / knee; the others follow the pose. */
const poles = new Map<string, Vec3>();
let ikRunning = false;

/** The document as text. The root is always said, so that the text is the whole pose wherever it is dropped. */
const toText = (p: FullPose) => serializePoseText({ ...p, root: p.root ?? {} }, ctx());

function setPose(next: FullPose, fromText = false, diagnostics: readonly Diagnostic[] = []) {
  const warnings: Diagnostic[] = [];
  if (JSON.stringify(next.body) !== JSON.stringify(pose.body)) {
    const nextShape = boxmanParamsFromBody(next.body ?? {});
    for (const key of nextShape.clamped) warnings.push({ severity: "warning", message: `body ${key}: このデモで扱える範囲に収めました（${nextShape.params[key]}）` });
    if (JSON.stringify(nextShape.params) !== JSON.stringify(shape.params)) {
      scene.remove(model.scene);
      model.dispose();
      shape = nextShape;
      build();
      gizmo.setModel(model);
    }
  }
  pose = next;
  if (!ikRunning) for (const bone of poles.keys()) poles.set(bone, poleSeat(bone)); // posed otherwise: the poles follow
  applyPose(model, pose.muscles, pose.root);
  for (const name of model.expressionNames) model.setExpression(name, (pose.expressions?.preset as Partial<Record<ExpressionPreset, number>> | undefined)?.[name] ?? 0);
  model.setLookAt(pose.lookAt?.yaw ?? 0, pose.lookAt?.pitch ?? 0);
  if (!fromText) {
    editBase = pose;
    poseText.value = toText(pose);
  }
  showDiagnostics([...diagnostics, ...warnings]);
}

// --- pole targets: where the elbows and knees point ---
const POLES = ["leftLowerArm", "rightLowerArm", "leftLowerLeg", "rightLowerLeg"];
const POLE_ID = "pole:";
/** From the elbow / knee (m, for a body of the usual height). */
const POLE_DISTANCE = 0.3;
/** Where a pole is when it only follows the pose. */
function poleSeat(bone: string): Vec3 {
  const s = ikState();
  const d = bendDirection(rig, s, bone)!;
  const p = ikBones(rig, s).get(bone)!.position;
  const k = POLE_DISTANCE * bodyScale();
  return [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];
}
const poleTargets = (except?: string): IkPole[] => [...poles].filter(([b]) => b !== except).map(([bone, position]) => ({ bone, position }));

// --- undo ---
const undoStack: FullPose[] = [];
let redoStack: FullPose[] = [];
const undoButton = $<HTMLButtonElement>("undo");
const redoButton = $<HTMLButtonElement>("redo");
function showHistory() {
  undoButton.disabled = undoStack.length === 0;
  redoButton.disabled = redoStack.length === 0;
}
/** Remember `before` as a step to go back to, if the pose has changed since. */
function commit(before: FullPose) {
  if (JSON.stringify(before) === JSON.stringify(pose)) return;
  undoStack.push(before);
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
  showHistory();
}
function step(from: FullPose[], to: FullPose[]) {
  const p = from.pop();
  if (!p) return;
  to.push(pose);
  setPose(p);
  if (mode === "sit") readSeat();
  showHistory();
}
const undo = () => step(undoStack, redoStack);
const redo = () => step(redoStack, undoStack);
undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches("textarea, input[type=text], input[type=number]")) return;
  const key = e.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  e.preventDefault();
  if (key === "y" || e.shiftKey) redo();
  else undo();
});
/** One edit made at once (a button, a file). */
function edit(next: FullPose, diagnostics: readonly Diagnostic[] = []) {
  const before = pose;
  setPose(next, false, diagnostics);
  if (mode === "sit") sitDown();
  commit(before);
}

// --- full-body IK ---
const PINNABLE = ["leftHand", "rightHand", "leftFoot", "rightFoot", "head"];
const PIN_COLOR = 0xffd640;
const pins = new Set(["leftFoot", "rightFoot"]);
const moveRoot = $<HTMLInputElement>("move-root");
const PIN_WEIGHT = 10;

const rootOf = (p: FullPose) => ({ position: p.root?.position ?? rest.get("hips")!, rotation: p.root?.rotation ?? ([0, 0, 0, 1] as Quat) });
/** The root as written in the document: a rotation only if there is one. */
const rootDoc = (position: Vec3, rotation: Quat): PoseRoot => ({ position, ...(Math.abs(rotation[3]) < 1 - 1e-9 ? { rotation } : {}) });
const ikState = (): IkState => ({ muscles: pose.muscles, ...rootOf(pose) });
function setIk(s: IkState) {
  const moved = JSON.stringify(rootOf(pose)) !== JSON.stringify({ position: s.position, rotation: s.rotation });
  ikRunning = true;
  setPose({ ...pose, muscles: { ...s.muscles }, ...(moved ? { root: rootDoc(s.position, s.rotation) } : {}) });
  ikRunning = false;
}

let drag: { before: FullPose; start: IkState; bones: Map<string, BoneTransform>; fingers?: FingerDrag } | undefined;
function beginDrag() {
  const start = ikState();
  drag = { before: pose, start, bones: ikBones(rig, start) };
}
function endDrag() {
  if (!drag) return;
  const { before } = drag;
  drag = undefined;
  commit(before);
  if (mode === "sit") rememberFeet();
}
const pinTargets = (except?: string): IkTarget[] =>
  [...pins].filter((b) => b !== except).map((bone) => ({ bone, ...drag!.bones.get(bone)!, weight: PIN_WEIGHT }));

/** The hips are where they are told to be; the pinned ends stay. */
function moveHips(position: Vec3, rotation: Quat) {
  if (!drag) return;
  setIk(solveFullBody(rig, { muscles: pose.muscles, position, rotation }, pinTargets(), { moveRoot: false, rest: { ...drag.start, position, rotation }, poles: poleTargets() }));
}

const endOf = (bone: string) => (bone.endsWith("LowerArm") ? bone.replace("LowerArm", "Hand") : bone.endsWith("LowerLeg") ? bone.replace("LowerLeg", "Foot") : undefined);
/** The limb turns to point at the pole, which stays where it is put; the hand / foot stays too. */
function dragPole(bone: string, world: THREE.Vector3) {
  if (!drag) return;
  setPole(bone, [world.x, world.y, world.z]);
  const end = endOf(bone)!;
  const targets = pinTargets(end);
  // a foot stays flat; a hand turns with the forearm (holding it would bend the trunk)
  const { position, rotation } = drag.bones.get(end)!;
  targets.push({ bone: end, position, ...(end.endsWith("Foot") ? { rotation } : {}), weight: PIN_WEIGHT });
  setIk(solveFullBody(rig, ikState(), targets, { moveRoot: false, rest: drag.start, poles: poleTargets() }));
}

function dragBone(bone: string, world: THREE.Vector3) {
  if (!drag) return;
  const position: Vec3 = [world.x, world.y, world.z];
  if (bone === "hips") return moveHips(position.map((v) => Math.round(v * 1e4) / 1e4) as unknown as Vec3, drag.start.rotation);
  const from = drag.bones.get(bone)!;
  const targets = pinTargets(bone);
  // feet stay flat and the head keeps looking the same way; a hand follows the forearm
  const keepRotation = /Foot$|^head$/.test(bone);
  targets.push({ bone, position, ...(keepRotation ? { rotation: from.rotation } : {}), weight: 1 });
  // an elbow / a knee turns about the line to the end of its limb, which stays
  const end = endOf(bone);
  if (end && !pins.has(end)) targets.push({ bone: end, ...drag.bones.get(end)!, weight: 3 });
  const footHeld = targets.some((t) => t.bone.endsWith("Foot") && t.bone !== bone);
  const hipsFree = mode === "full" && moveRoot.checked && footHeld && !end && !bone.endsWith("Foot");
  setIk(solveFullBody(rig, ikState(), targets, { moveRoot: hipsFree, rest: drag.start, poles: poleTargets(bone) }));
  if (poles.has(bone)) poles.set(bone, poleSeat(bone)); // the joint itself is dragged: its pole follows
}

// --- hands: one handle per finger, and one for all ---
interface FingerDrag {
  side: Side;
  fingers: readonly Finger[];
  /** Screen directions (unit) that curl / spread. */
  curl: THREE.Vector2;
  spread: THREE.Vector2;
  axis?: "curl" | "spread";
}
const CURL_PX = 220;
const SPREAD_PX = 140;
let side: Side = "left";
const bothHands = $<HTMLInputElement>("both-hands");
const withThumb = $<HTMLInputElement>("with-thumb");
const ALL = "all-fingers";

const nodeOf = (bone: string) => model.getBoneNode(bone)!;
const worldOf = (bone: string) => nodeOf(bone).getWorldPosition(new THREE.Vector3());
function tipOf(s: Side, f: Finger): THREE.Vector3 {
  const bone = tipBone(s, f);
  const prev = f === "Thumb" ? `${s}ThumbProximal` : `${s}${f}Intermediate`;
  const along = new THREE.Vector3(...rest.get(bone)!).sub(new THREE.Vector3(...rest.get(prev)!)).normalize();
  return nodeOf(bone).localToWorld(along.multiplyScalar(0.025 * bodyScale()));
}
/** Which way a fingertip goes on the screen when the muscles change. */
function screenMove(f: Finger, names: readonly string[]): THREE.Vector2 {
  const at = (delta: number) => {
    applyPose(model, addNormalized(pose.muscles, names, delta, model.effective.limits), pose.root);
    model.scene.updateMatrixWorld(true);
    return handles.toScreen(tipOf(side, f));
  };
  const move = at(0.12).sub(at(-0.12));
  applyPose(model, pose.muscles, pose.root);
  model.scene.updateMatrixWorld(true);
  return move;
}
function beginFingers(id: string): FingerDrag {
  const all = id === ALL;
  const fingers = all ? FINGERS.filter((f) => f !== "Thumb" || withThumb.checked) : [id as Finger];
  const lead: Finger = all ? "Middle" : (id as Finger);
  const curl = screenMove(lead, curlMuscles(side, lead));
  if (curl.length() < 3) curl.set(0, 1); // seen along the movement: down curls
  curl.normalize();
  const fan: Finger = all ? "Index" : (id as Finger);
  const move = screenMove(fan, [spreadMuscle(side, fan)]);
  const spread = new THREE.Vector2(-curl.y, curl.x);
  if (move.dot(spread) < 0) spread.negate();
  return { side, fingers, curl, spread };
}
function dragFingers(d: FingerDrag, p: PointDrag) {
  const by = new THREE.Vector2(p.dx, p.dy);
  const c = by.dot(d.curl), s = by.dot(d.spread);
  // one at a time, chosen by the first movement
  if (!d.axis) {
    if (by.length() < 8) return;
    d.axis = Math.abs(c) >= Math.abs(s) ? "curl" : "spread";
  }
  const names =
    d.axis === "curl"
      ? d.fingers.flatMap((f) => curlMuscles(d.side, f))
      : // all: fan out from the middle finger, which stays
        d.fingers.filter((f) => d.fingers.length === 1 || f !== "Middle").map((f) => spreadMuscle(d.side, f));
  setFingers(addNormalized(drag!.before.muscles, names, d.axis === "curl" ? c / CURL_PX : s / SPREAD_PX, model.effective.limits));
}
const other = (s: Side): Side => (s === "left" ? "right" : "left");
/** Set the muscles; with "both hands", the other hand's fingers take the values of this one. */
function setFingers(muscles: Record<string, number>) {
  setPose({ ...pose, muscles: bothHands.checked ? matchHands(muscles) : muscles });
}
function matchHands(muscles: Record<string, number>): Record<string, number> {
  const isOf = (n: string, s: Side) => isInParts(n.slice(0, n.lastIndexOf(".")), [`${s}Hand`]);
  const copied = copySide(Object.fromEntries(Object.entries(muscles).filter(([n]) => isOf(n, side))), side);
  return { ...Object.fromEntries(Object.entries(muscles).filter(([n]) => !isOf(n, other(side)))), ...copied };
}

// --- handles ---
const SIDE_COLOR = { left: 0x4aa8ff, right: 0xff7a90, center: 0x6fdc6f };
const colorOf = (bone: string) => (pins.has(bone) ? PIN_COLOR : bone.startsWith("left") ? SIDE_COLOR.left : bone.startsWith("right") ? SIDE_COLOR.right : SIDE_COLOR.center);
const FULL = ["hips", "head", "leftHand", "rightHand", "leftFoot", "rightFoot", "leftLowerArm", "rightLowerArm", "leftLowerLeg", "rightLowerLeg"];
const boneHandle = (bone: string): PointHandle => ({
  id: bone,
  color: colorOf(bone),
  size: /LowerArm|LowerLeg/.test(bone) ? 11 : bone === "hips" ? 20 : 16,
  shape: bone === "hips" ? "box" : "sphere",
  position: () => worldOf(bone),
  pickFirst: true,
  // the hips have the root gizmo
  ...(bone === "hips" ? {} : { axes: () => new THREE.Quaternion(...boneFrame(ikBones(rig, ikState()), bone)) }),
});
const poleHandle = (bone: string): PointHandle => ({
  id: POLE_ID + bone,
  color: poles.has(bone) ? PIN_COLOR : colorOf(bone),
  size: 13,
  shape: "diamond",
  position: () => new THREE.Vector3(...(poles.get(bone) ?? poleSeat(bone))),
  lineFrom: () => worldOf(bone),
  pickFirst: true,
  axes: () => {
    const bones = ikBones(rig, ikState());
    const at = (b: string) => bones.get(b)!.position;
    return new THREE.Quaternion(...poleFrame(at(bone.replace("Lower", "Upper")), at(bone), at(endOf(bone)!), poles.get(bone) ?? poleSeat(bone)));
  },
});
/** Select a handle: its move gizmo appears (for the hips, the root gizmo), and the muscle rings go. */
function pickHandle(id: string | undefined) {
  gizmo.select(id === "hips" ? "hips" : undefined);
  handles.select(id);
  showSelected();
}
const handles = new PointHandles({
  camera,
  dom: viewport,
  scene,
  onStart: (id) => {
    controls.enabled = false;
    beginDrag();
    if (mode === "hand") drag!.fingers = beginFingers(id);
  },
  onDrag: (id, p) => {
    if (drag?.fingers) dragFingers(drag.fingers, p);
    else if (id.startsWith(POLE_ID)) dragPole(id.slice(POLE_ID.length), p.world);
    else dragBone(id, p.world);
  },
  onPick: pickHandle,
  onEnd: (id, clicked) => {
    controls.enabled = true;
    endDrag();
    if (!clicked || mode === "hand") return;
    // a click on the handle that is already selected
    if (id === "hips") pickHandle(undefined);
    else if (PINNABLE.includes(id)) setPin(id, !pins.has(id));
    else if (id.startsWith(POLE_ID)) {
      const bone = id.slice(POLE_ID.length);
      setPole(bone, poles.has(bone) ? undefined : poleSeat(bone));
    }
  },
  onHover: (id) => {
    if (id === undefined) showSelected();
    else if (id.startsWith(POLE_ID)) {
      const bone = id.slice(POLE_ID.length);
      info.textContent = `${PIN_LABEL[bone]}のポールターゲット（${handles.selectedId === id ? `ドラッグで向きを変えて固定、もう一度クリックで${poles.has(bone) ? "固定を解除" : "固定"}` : "クリックで移動 gizmo"}）`;
    } else if (id === ALL) info.textContent = "指全体: 曲げる / 開く";
    else if (mode === "hand") info.textContent = `${boneLabel(tipBone(side, id as Finger))}: この指を曲げる / 開く`;
    else info.textContent = `${boneLabel(id)}${handles.selectedId !== id ? `（クリックで${id === "hips" ? "移動・回転の" : "移動"} gizmo）` : PINNABLE.includes(id) ? `（もう一度クリックで${pins.has(id) ? "固定を解除" : "固定"}）` : ""}`;
  },
});
function showHandles() {
  if (mode === "hand") {
    const knuckle = `${side}MiddleProximal`;
    handles.set([
      ...FINGERS.map((f): PointHandle => ({ id: f, color: SIDE_COLOR[side], size: 15, shape: "sphere", position: () => tipOf(side, f) })),
      { id: ALL, color: 0xffa040, size: 20, shape: "box", position: () => nodeOf(knuckle).parent!.localToWorld(nodeOf(knuckle).position.clone().add(new THREE.Vector3(0, 0.05 * bodyScale(), 0))) },
    ]);
  } else handles.set([...POLES.map(poleHandle), ...(mode === "sit" ? FULL.filter((b) => b !== "hips") : FULL).map(boneHandle)]);
}

// --- pins ---
const pinBoxes = new Map<string, HTMLInputElement>();
const PIN_LABEL: Readonly<Record<string, string>> = { leftHand: "左手", rightHand: "右手", leftFoot: "左足", rightFoot: "右足", head: "頭", leftLowerArm: "左ひじ", rightLowerArm: "右ひじ", leftLowerLeg: "左ひざ", rightLowerLeg: "右ひざ" };
for (const bone of [...PINNABLE, ...POLES]) {
  const isPole = POLES.includes(bone);
  const label = Object.assign(document.createElement("label"), { className: "twist-switch" });
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: pins.has(bone) });
  box.addEventListener("change", () => (isPole ? setPole(bone, box.checked ? poleSeat(bone) : undefined) : setPin(bone, box.checked)));
  label.append(box, PIN_LABEL[bone]!);
  $(isPole ? "poles" : "pins").appendChild(label);
  pinBoxes.set(bone, box);
}
function setPin(bone: string, on: boolean) {
  if (on) pins.add(bone);
  else pins.delete(bone);
  pinBoxes.get(bone)!.checked = on;
  handles.setColor(bone, colorOf(bone));
}

/** Keep the pole at `position`; undefined: it follows the pose again. */
function setPole(bone: string, position: Vec3 | undefined) {
  if (position) poles.set(bone, position);
  else poles.delete(bone);
  pinBoxes.get(bone)!.checked = !!position;
  handles.setColor(POLE_ID + bone, position ? PIN_COLOR : colorOf(bone));
}

// --- the other gizmos: single muscles, and the root ---
const rootGizmo = new RootGizmo({
  camera,
  dom: viewport,
  scene,
  getRoot: () => rootOf(pose),
  onChange: (root) => moveHips(root.position, root.rotation),
  onDragState: (dragging) => {
    controls.enabled = !dragging;
    if (dragging) beginDrag();
    else endDrag();
  },
});
const gizmo = new MuscleGizmo({
  camera,
  dom: viewport,
  scene,
  getValues: () => pose.muscles,
  onChange: (name, deg) => {
    const muscles = { ...pose.muscles };
    if (deg === 0) delete muscles[name];
    else muscles[name] = deg;
    if (mode === "hand") setFingers(muscles);
    else setPose({ ...pose, muscles });
  },
  onDragState: (dragging) => {
    controls.enabled = !dragging;
    if (dragging) beginDrag();
    else endDrag();
  },
  onSelect: (bone) => {
    handles.select(bone === "hips" ? "hips" : undefined);
    rootGizmo.setActive(bone === "hips" && mode === "full");
    showSelected();
  },
});
function showSelected() {
  const id = handles.selectedId;
  const pole = id?.startsWith(POLE_ID) ? id.slice(POLE_ID.length) : undefined;
  const bone = gizmo.selectedBone ?? id;
  info.textContent = pole
    ? `選択中: ${PIN_LABEL[pole]}のポールターゲット`
    : bone
      ? `選択中: ${boneLabel(bone, profile)}`
      : mode === "hand"
        ? "ハンドルをドラッグ、または体の部位をクリック"
        : "ハンドルか体の部位をクリック";
}
gizmo.setModel(model!);

// --- sitting ---
const chair = new THREE.Group();
const chairMat = new THREE.MeshStandardMaterial({ color: 0x8a6d4b, roughness: 0.9 });
const chairPart = () => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), chairMat);
  chair.add(m);
  return m;
};
const seatMesh = chairPart();
const backMesh = chairPart();
const legMeshes = [0, 1, 2, 3].map(chairPart);
chair.visible = false;
scene.add(chair);
const seatRange = $<HTMLInputElement>("seat-range");
const seatNum = $<HTMLInputElement>("seat-num");
let seatY = 0;
/** Where the feet stand, to come back to when the seat has been too high for them. */
let feet: IkTarget[] = [];

const thighHalf = () => {
  const k = bodyScale();
  return halfWidth("leftUpperLeg", (rest.get("leftUpperLeg")![1] - rest.get("leftLowerLeg")![1]) / k) * k;
};
/** From the seat to the hips: half a thigh, and from the leg joint to the hips. */
const hipsAboveSeat = () => thighHalf() + rest.get("hips")![1] - rest.get("leftUpperLeg")![1];
/** The seat height at which the thighs are level and the feet on the floor. */
const naturalSeat = () => rest.get("leftLowerLeg")![1] - thighHalf();

function placeChair() {
  const { position: p, rotation: q } = rootOf(pose);
  const k = bodyScale();
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...q));
  chair.position.set(p[0], 0, p[2]);
  chair.rotation.y = Math.atan2(forward.x, forward.z);
  const w = 0.42 * k, d = 0.4 * k, t = 0.03 * k, z = 0.08 * k;
  seatMesh.scale.set(w, t, d);
  seatMesh.position.set(0, seatY - t / 2, z);
  backMesh.scale.set(w, 0.45 * k, t);
  backMesh.position.set(0, seatY + 0.225 * k, z - d / 2 - t / 2);
  legMeshes.forEach((m, i) => {
    m.scale.set(t, Math.max(seatY - t, 0.001), t);
    m.position.set((i % 2 ? 1 : -1) * (w - t) * 0.5, (seatY - t) / 2, z + (i < 2 ? 1 : -1) * (d - t) * 0.5);
  });
  seatRange.min = seatNum.min = "0.05";
  seatRange.max = seatNum.max = (rest.get("leftUpperLeg")![1] * 1.1).toFixed(2);
  seatRange.value = String(seatY);
  seatNum.value = seatY.toFixed(3);
}
function rememberFeet() {
  const bones = ikBones(rig, ikState());
  feet = ["leftFoot", "rightFoot"].map((bone) => ({ bone, ...bones.get(bone)!, weight: PIN_WEIGHT }));
}
const readSeat = () => {
  seatY = Math.max(0.05, rootOf(pose).position[1] - hipsAboveSeat());
  placeChair();
  rememberFeet();
};
/** The legs of a sitting pose at the natural height, over the rest of the pose (the subtree rule of partial poses). */
function sitPose() {
  const legs = parsePoseText("@parts legs\nboth.UpperLeg flexion=90\nboth.LowerLeg flexion=90\n").pose;
  const { position: p } = rootOf(pose);
  const y = Math.round((naturalSeat() + hipsAboveSeat()) * 1e4) / 1e4;
  setPose({ ...mergePose(pose, legs), root: { position: [p[0], y, p[2]] } });
}
/** Sit on the chair, unless the pose already sits. */
function sitDown(force = false) {
  const sits = ["left", "right"].every((s) => (pose.muscles[`${s}UpperLeg.flexion`] ?? 0) > 40) && pose.root?.position;
  if (force || !sits) sitPose();
  readSeat();
}
function setSeat(y: number) {
  seatY = Math.min(Number(seatRange.max), Math.max(Number(seatRange.min), y));
  const { position: p, rotation } = rootOf(pose);
  const position: Vec3 = [p[0], Math.round((seatY + hipsAboveSeat()) * 1e4) / 1e4, p[2]];
  const state: IkState = { muscles: pose.muscles, position, rotation };
  setIk(solveFullBody(rig, state, feet, { moveRoot: false, rest: state, poles: poleTargets() }));
  placeChair();
}
let seatBefore: FullPose | undefined;
seatRange.addEventListener("input", () => {
  seatBefore ??= pose;
  setSeat(Number(seatRange.value));
});
seatRange.addEventListener("change", () => {
  if (seatBefore) commit(seatBefore);
  seatBefore = undefined;
});
seatNum.addEventListener("change", () => {
  const before = pose;
  setSeat(Number(seatNum.value) || seatY);
  commit(before);
});
$("sit-reset").addEventListener("click", () => {
  const before = pose;
  sitDown(true);
  commit(before);
});

// --- modes ---
let bodyView: { position: THREE.Vector3; target: THREE.Vector3 } | undefined;
/** Look at the back of the hand from a little in front; the view of the body comes back with its modes. */
function viewHand() {
  bodyView ??= { position: camera.position.clone(), target: controls.target.clone() };
  const target = worldOf(`${side}MiddleProximal`);
  const k = bodyScale();
  controls.target.copy(target);
  camera.position.copy(target).add(new THREE.Vector3((side === "left" ? 1 : -1) * 0.5 * k, 0.2 * k, 0.45 * k));
  controls.update();
}
function setMode(next: Mode) {
  const before = pose;
  mode = next;
  for (const b of document.querySelectorAll<HTMLElement>("#rig-modes [data-mode]")) b.classList.toggle("active", b.dataset.mode === mode);
  for (const el of document.querySelectorAll<HTMLElement>("[data-for]")) el.hidden = !el.dataset.for!.split(" ").includes(mode);
  gizmo.select(undefined);
  chair.visible = mode === "sit";
  if (mode === "sit") sitDown();
  if (mode === "hand") viewHand();
  else if (bodyView) {
    camera.position.copy(bodyView.position);
    controls.target.copy(bodyView.target);
    controls.update();
    bodyView = undefined;
  }
  showHandles();
  commit(before);
}
for (const b of document.querySelectorAll<HTMLElement>("#rig-modes [data-mode]")) b.addEventListener("click", () => setMode(b.dataset.mode as Mode));
for (const b of document.querySelectorAll<HTMLElement>("#hand-sides [data-side]")) {
  b.addEventListener("click", () => {
    side = b.dataset.side as Side;
    for (const x of document.querySelectorAll<HTMLElement>("#hand-sides [data-side]")) x.classList.toggle("active", x === b);
    gizmo.select(undefined);
    viewHand();
    showHandles();
  });
}
bothHands.addEventListener("change", () => {
  if (bothHands.checked) edit({ ...pose, muscles: matchHands(pose.muscles) });
});

// --- editing ---
$("mirror").addEventListener("click", () => edit(mirrorPose(pose, profile)));
$("left-to-right").addEventListener("click", () => edit({ ...pose, muscles: copySide(pose.muscles, "left") }));
$("right-to-left").addEventListener("click", () => edit({ ...pose, muscles: copySide(pose.muscles, "right") }));
$("reset-root").addEventListener("click", () => {
  const { root: _, ...rest } = pose;
  edit(rest);
});
for (const p of PRESETS) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: p.name });
  b.addEventListener("click", () => {
    const r = parsePoseText(p.text, ctx());
    const { root: _, ...rest } = r.pose; // presets keep the current root
    edit(mergePose(pose, rest), r.diagnostics);
  });
  $(p.partial ? "partial-presets" : "presets").appendChild(b);
}

// --- text and files ---
let textBefore: FullPose | undefined;
poseText.addEventListener("input", () => {
  textBefore ??= pose;
  const r = parsePoseDocument(poseText.value, ctx());
  setPose(mergePose(editBase, r.pose), true, r.diagnostics);
});
poseText.addEventListener("blur", () => {
  editBase = pose;
  poseText.value = toText(pose);
  if (mode === "sit") readSeat();
  if (textBefore) commit(textBefore);
  textBefore = undefined;
});
async function usePoseFile(file: File) {
  if (!isPoseFile(file)) return showDiagnostics([{ severity: "error", message: `${file.name}: ポーズのテキスト（.txt）か JSON（.json）をドロップしてください` }]);
  const r: ParseResult = parsePoseDocument(await file.text(), ctx());
  edit(mergePose(pose, r.pose), r.diagnostics);
}
acceptFile(viewport, (file) => void usePoseFile(file));
acceptFile(viewGizmo.element, (file) => void usePoseFile(file));
acceptFile(poseText, (file) => void usePoseFile(file));

const DOWNLOADS: ReadonlyArray<[label: string, suffix: string, parts?: PosePart[]]> = [
  ["全身", ""],
  ["脚だけ", "-legs", ["legs"]],
  ["左手だけ", "-left-hand", ["leftHand"]],
  ["右手だけ", "-right-hand", ["rightHand"]],
  ["両手だけ", "-hands", ["leftHand", "rightHand"]],
];
for (const [label, suffix, parts] of DOWNLOADS) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
  if (parts) b.title = `部分ポーズ（@parts ${parts.join(" ")}、${parts.reduce((n, p) => n + partBones(profile, p).length, 0)} ボーン）`;
  b.addEventListener("click", () => {
    const name = $<HTMLInputElement>("file-name").value.trim().replace(/[\\/:*?"<>|]/g, "_") || "pose";
    downloadText(`${name}${suffix}.txt`, parts ? serializePoseText(cutParts(pose, parts), ctx()) : toText(pose));
  });
  $("downloads").appendChild(b);
}

// --- start: arms down, the usual place to pose from ---
setPose(mergePose(pose, parsePoseText(PRESETS.find((p) => p.name === "腕下ろし")!.text).pose));
showHandles();
showHistory();
showSelected();
renderer.setAnimationLoop(() => {
  viewGizmo.update();
  gizmo.update();
  rootGizmo.update();
  handles.update();
  renderer.render(scene, camera);
});
