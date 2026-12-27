import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { defaultProfile as profile } from "./muscles/profile";
import { mergePose, parseMusclesObject, parsePoseText, serializePoseText, type Diagnostic, type FullPose, type PoseContext } from "./pose";
import { applyPose, loadVrmFromFile, type LoadedModel } from "./vrm/model";
import { boxmanBody, boxmanBodyScale, boxmanParams, createBoxman, type BoxmanModel, type BoxmanParams, type BoxmanSkeleton } from "./vrm/boxman";
import { boxmanSkeletonFromVrm } from "./vrm/boxmanFromVrm";
import { estimateShape, fitPose, type FitResult } from "./imagePose/fit";
import { mirrorFit, smoothFit } from "./imagePose/stream";
import type { VideoDetector } from "./imagePose/detect";
import { drawPreview } from "./imagePose/preview";
import { eyeAngles, type ExpressionPreset } from "./vrm/boxmanFace";
import { MuscleGizmo } from "./gizmo/muscleGizmo";
import { RootGizmo, type RootState } from "./gizmo/rootGizmo";
import { PRESETS } from "./ui/presets";
import { boneLabel } from "./ui/ja";
import type { Quat, Vec3 } from "./muscles/math";

/**
 * box man demo (boxman/README.md): body shape on the left, pose (text) / expressions / lookAt on the
 * right, the box man in the middle. Dropping a VRM builds the box man from its skeleton (§4), and the
 * VRM can be shown beside it with the same pose, expressions and lookAt. Dropping a photo of a person sets the
 * body shape, pose, expressions and lookAt from it (boxman/README.md §7, MediaPipe); the webcam drives the
 * pose, expressions and lookAt frame by frame (§7.4).
 * The text holds all of it (pose notation 0.2: body, root, muscles, expression, lookAt), synced both ways.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = $("viewport");
const poseText = $<HTMLTextAreaElement>("pose-text");
const diagList = $("diagnostics");
const selectedInfo = $("selected-bone");

// --- three.js scene (same setup as the muscle demo) ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(import.meta.env.DEV ? 0x3a2f45 : 0x303236);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
camera.position.set(0, 1.3, 3.2);
const controls = new OrbitControls(camera, renderer.domElement);
// Left button is reserved for the gizmos; middle = pan, right = rotate, wheel = zoom.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.target.set(0, 1.0, 0);
controls.update();
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
const light = new THREE.DirectionalLight(0xffffff, 1.5);
light.position.set(1, 2, 3);
scene.add(light);
scene.add(new THREE.GridHelper(4, 8, 0x666666, 0x444444));
scene.add(new THREE.AxesHelper(0.3));

function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();

// --- state ---
let params: BoxmanParams = boxmanParams();
let model: BoxmanModel = createBoxman(profile, params);
scene.add(model.scene);
/** The VRM the box man is built from (none: from the parameters). */
let source: { name: string; skeleton: BoxmanSkeleton; vrm: LoadedModel } | undefined;
/** Where the VRM stands, beside the box man (toward the model's right = screen left). */
const VRM_OFFSET_X = -0.9;
let pose: FullPose = { profile: profile.id, muscles: {} };
const expressions = new Map<ExpressionPreset, number>();
/** Expressions from the text that the box man lacks (neutral and custom ones): only for the VRM beside it. */
let vrmExpressions: Record<string, number> = {};
const look = { yaw: 0, pitch: 0 };
/** Muscle limits: the box man's (from a VRM: its bones and SYNKAI_tpose_muscles overrides). */
const ctx = (): PoseContext => ({ profile, limits: model.effective.limits });

/** Everything shown, as one pose document. All the sections are there, so that the text says it all. */
function snapshot(): FullPose {
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const { neutral, ...custom } = vrmExpressions;
  const preset: Record<string, number> = {};
  for (const name of exprSetters.keys()) {
    const w = round(expressions.get(name) ?? 0);
    if (w && !isLook(name)) preset[name] = w; // the look* presets are not part of the notation (use lookAt)
  }
  if (neutral) preset.neutral = neutral;
  return {
    ...pose,
    root: pose.root ?? {},
    // built from a VRM: the shape is the VRM's
    ...(source ? {} : { body: boxmanBody(params) }),
    expressions: { preset, custom },
    lookAt: { yaw: round(look.yaw), pitch: round(look.pitch) },
  };
}
const isLook = (name: string) => name.startsWith("look");

/** What an edited text is laid over: what was shown before the edit. */
let editBase: FullPose = pose;
/** Write the current state to the text. */
function refreshText() {
  editBase = snapshot();
  poseText.value = serializePoseText(editBase, ctx());
}

function showDiagnostics(list: readonly Diagnostic[]) {
  diagList.replaceChildren(
    ...list.map((d) => {
      const li = document.createElement("li");
      li.className = d.severity;
      li.textContent = `${d.severity === "error" ? "エラー" : "警告"} ${d.line !== undefined ? `L${d.line}: ` : ""}${d.message}`;
      return li;
    }),
  );
}

function setPose(next: FullPose, fromText: boolean, diagnostics: readonly Diagnostic[] = []) {
  pose = next;
  if (!fromText) refreshText();
  showDiagnostics([...(source?.vrm.diagnostics ?? []), ...diagnostics]);
  applyPose(model, pose.muscles, pose.root);
  if (source) applyVrmPose(source.vrm);
}

/** The VRM beside the box man: the same pose (its scene is moved by the offset). */
function applyVrmPose(vrm: LoadedModel) {
  applyPose(vrm, pose.muscles, pose.root);
}

function setExpression(name: ExpressionPreset, w: number) {
  model.setExpression(name, w);
  source?.vrm.vrm?.expressionManager?.setValue(name, w);
}

/** Set the neutral / custom expressions of the VRM. Returns the names it does not have. */
function setVrmExpressions(values: Record<string, number>): string[] {
  const manager = source?.vrm.vrm?.expressionManager;
  for (const name of Object.keys(vrmExpressions)) manager?.setValue(name, 0);
  vrmExpressions = values;
  for (const [name, w] of Object.entries(values)) manager?.setValue(name, w);
  return Object.keys(values).filter((name) => name !== "neutral" && !manager?.getExpression(name));
}

function setLookAt() {
  model.setLookAt(look.yaw, look.pitch);
  const lookAt = source?.vrm.vrm?.lookAt;
  if (lookAt) {
    // three-vrm: yaw > 0 = toward the model's left, pitch > 0 = down
    lookAt.yaw = look.yaw;
    lookAt.pitch = -look.pitch;
  }
}

/** Rebuild the box man for the current parameters, keeping pose, expressions, lookAt and selection. */
function rebuild() {
  const selected = gizmo?.selectedBone;
  scene.remove(model.scene);
  model.dispose();
  model = createBoxman(profile, params, source?.skeleton);
  scene.add(model.scene);
  for (const [name, w] of expressions) model.setExpression(name, w);
  setLookAt();
  showLook();
  applyPose(model, pose.muscles, pose.root);
  if (gizmo) {
    gizmo.setModel(model);
    if (selected) gizmo.select(selected);
  }
}

// --- generic slider row: label, range, number ---
function sliderRow(parent: HTMLElement, label: string, min: number, max: number, step: number, value: number, onInput: (v: number) => void) {
  const row = document.createElement("label");
  row.className = "value-row";
  const name = Object.assign(document.createElement("span"), { className: "value-name", textContent: label });
  const range = Object.assign(document.createElement("input"), { type: "range", min: String(min), max: String(max), step: String(step) });
  const num = Object.assign(document.createElement("input"), { type: "number", min: String(min), max: String(max), step: String(step), className: "value-num" });
  const set = (v: number) => {
    range.value = String(v);
    num.value = String(+v.toFixed(3));
  };
  set(value);
  range.addEventListener("input", () => {
    num.value = range.value;
    onInput(Number(range.value));
  });
  num.addEventListener("change", () => {
    const v = Math.min(max, Math.max(min, Number(num.value) || 0));
    set(v);
    onInput(v);
  });
  row.append(name, range, num);
  parent.appendChild(row);
  return { set, inputs: [range, num] };
}

// --- left: body shape ---
const SHAPE_ROWS: Array<[keyof BoxmanParams, string, number, number, number]> = [
  ["height", "身長", 0.5, 2.5, 0.01],
  ["heads", "頭身", 2, 9, 0.1],
  ["shoulderWidth", "肩幅（UpperArm 間）", 0.1, 0.8, 0.005],
  ["hipWidth", "腰幅（UpperLeg 間）", 0.05, 0.5, 0.005],
  ["armLength", "腕の長さ（UpperArm〜Hand）", 0.1, 1.2, 0.005],
  ["legLength", "股下（UpperLeg の高さ）", 0.1, 1.5, 0.005],
];
const shapeBox = $("shape-sliders");
const shapeSetters = new Map<keyof BoxmanParams, (v: number) => void>();
const shapeInputs: HTMLInputElement[] = [];
for (const [key, label, min, max, step] of SHAPE_ROWS) {
  const row = sliderRow(shapeBox, label, min, max, step, params[key], (v) => {
    const next = { ...params, [key]: v };
    if (key === "height" || key === "heads") {
      // the widths and lengths follow the body scale
      const k = boxmanBodyScale(next.height, next.heads) / boxmanBodyScale(params.height, params.heads);
      for (const d of ["shoulderWidth", "hipWidth", "armLength", "legLength"] as const) next[d] = params[d] * k;
    }
    params = next;
    refreshShapeSliders(key);
    rebuild();
    refreshText();
  });
  shapeSetters.set(key, row.set);
  shapeInputs.push(...row.inputs);
}
/** Show the parameters (from a VRM: measured, read-only). */
function refreshShapeSliders(except?: keyof BoxmanParams) {
  const shown = source ? model.params : params;
  for (const [key, set] of shapeSetters) if (key !== except) set(shown[key]);
  for (const input of shapeInputs) input.disabled = !!source;
}
$("shape-reset").addEventListener("click", () => {
  params = boxmanParams();
  refreshShapeSliders();
  rebuild();
  refreshText();
});

// --- right: pose ---
poseText.addEventListener("input", () => {
  const r = parsePoseText(poseText.value, ctx());
  const { body, expressions: ex, lookAt, ...rest } = mergePose(editBase, r.pose);
  const warnings: string[] = [];
  if (source) {
    if (r.pose.body) warnings.push("body: VRM から生成しているときは使いません（体型は VRM のもの）");
  } else if (body) {
    // first the written values, then what follows from them (the widths and lengths of the clamped height)
    const written = { ...body };
    const clamped = clampParams(written);
    const next = boxmanParams(written);
    for (const key of [...clamped, ...clampParams(next)]) warnings.push(`body ${key}: このデモで扱える範囲に収めました（${next[key]}）`);
    // rebuild only when the shape changes, not on every keystroke
    if (JSON.stringify(boxmanBody(next)) !== JSON.stringify(boxmanBody(params))) useParams(next);
  }
  if (ex) {
    const { neutral, ...preset } = ex.preset ?? {};
    const looks = [...expressions].filter(([name]) => isLook(name));
    setExpressions({ ...preset, ...Object.fromEntries(looks) });
    const missing = setVrmExpressions({ ...ex.custom, ...(neutral ? { neutral } : {}) });
    if (missing.length) warnings.push(`expression: ${missing.join(", ")} は表示中のモデルにありません`);
  }
  if (lookAt) setLook(lookAt.yaw, lookAt.pitch);
  setPose(rest, true, [...r.diagnostics, ...warnings.map((message) => ({ severity: "warning" as const, message }))]);
});
poseText.addEventListener("blur", refreshText);
for (const p of PRESETS) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: p.name });
  b.addEventListener("click", () => {
    const r = parsePoseText(p.text, ctx());
    const { root: _r, ...rest } = r.pose; // presets keep the current root
    setPose(mergePose(pose, rest), false, r.diagnostics);
  });
  $(p.partial ? "partial-presets" : "presets").appendChild(b);
}

// --- right: expressions ---
const EXPRESSION_GROUPS: Array<[string, ExpressionPreset[]]> = [
  ["感情", ["happy", "angry", "sad", "relaxed", "surprised"]],
  ["口", ["aa", "ih", "ou", "ee", "oh"]],
  ["まばたき", ["blink", "blinkLeft", "blinkRight"]],
  ["視線（lookAt の type が expression のとき用）", ["lookUp", "lookDown", "lookLeft", "lookRight"]],
];
const exprBox = $("expression-sliders");
const exprSetters = new Map<ExpressionPreset, (v: number) => void>();
for (const [group, names] of EXPRESSION_GROUPS) {
  exprBox.appendChild(Object.assign(document.createElement("div"), { className: "value-group", textContent: group }));
  for (const name of names) {
    const row = sliderRow(exprBox, name, 0, 1, 0.01, 0, (v) => {
      expressions.set(name, v);
      setExpression(name, v);
      refreshText();
    });
    exprSetters.set(name, row.set);
  }
}
$("expression-reset").addEventListener("click", () => {
  for (const name of expressions.keys()) setExpression(name, 0);
  expressions.clear();
  setVrmExpressions({});
  for (const set of exprSetters.values()) set(0);
  refreshText();
});
/** Set all the expressions (missing: 0), sliders included. */
function setExpressions(values: Partial<Record<ExpressionPreset, number>>, sliders = true) {
  for (const [name, set] of exprSetters) {
    const v = values[name] ?? 0;
    if (v) expressions.set(name, v);
    else expressions.delete(name);
    setExpression(name, v);
    if (sliders) set(v);
  }
}

// --- right: lookAt ---
const lookBox = $("lookat-sliders");
const lookOutput = $("lookat-output");
function showLook() {
  const max = source?.skeleton.lookAtInputMax;
  const a = (side: 1 | -1) => eyeAngles(side, look.yaw, look.pitch, max);
  const fmt = (side: 1 | -1) => `yaw ${a(side).yaw.toFixed(1)}°、pitch ${a(side).pitch.toFixed(1)}°`;
  const range = max
    ? `VRM の inputMaxValue: 内 ${max.horizontalInner}° / 外 ${max.horizontalOuter}° / 下 ${max.verticalDown}° / 上 ${max.verticalUp}°`
    : "inputMaxValue: 90°";
  lookOutput.textContent = `box マンの目のボーン: 左 ${fmt(1)}、右 ${fmt(-1)}（${range}）`;
}
const lookSetters = [
  sliderRow(lookBox, "yaw（+ = モデルの左）", -90, 90, 1, 0, (v) => {
    look.yaw = v;
    setLookAt();
    showLook();
    refreshText();
  }),
  sliderRow(lookBox, "pitch（+ = 上）", -90, 90, 1, 0, (v) => {
    look.pitch = v;
    setLookAt();
    showLook();
    refreshText();
  }),
];
/** Set the gaze, sliders included. */
function setLook(yaw: number, pitch: number) {
  look.yaw = yaw;
  look.pitch = pitch;
  lookSetters[0]!.set(yaw);
  lookSetters[1]!.set(pitch);
  setLookAt();
  showLook();
}
$("lookat-reset").addEventListener("click", () => {
  setLook(0, 0);
  refreshText();
});
showLook();

// --- box man and gizmos ---
let gizmo: MuscleGizmo | undefined;
const currentRoot = (): RootState | undefined => {
  const hips = model.getBoneNode("hips");
  if (!hips) return undefined;
  const p = hips.getWorldPosition(new THREE.Vector3());
  return { position: pose.root?.position ?? ([p.x, p.y, p.z] as Vec3), rotation: pose.root?.rotation ?? ([0, 0, 0, 1] as Quat) };
};
const rootGizmo = new RootGizmo({
  camera,
  dom: viewport,
  scene,
  getRoot: currentRoot,
  onChange: (root) => setPose({ ...pose, root: { position: root.position, rotation: root.rotation } }, false),
  onDragState: (dragging) => (controls.enabled = !dragging),
});
gizmo = new MuscleGizmo({
  camera,
  dom: viewport,
  scene,
  getValues: () => pose.muscles,
  onChange: (name, deg) => {
    const muscles = { ...pose.muscles };
    if (deg === 0) delete muscles[name];
    else muscles[name] = deg;
    setPose({ ...pose, muscles }, false);
  },
  onDragState: (dragging) => (controls.enabled = !dragging),
  onSelect: (bone) => {
    selectedInfo.textContent = bone ? `選択中: ${boneLabel(bone, profile)}${bone === "hips" ? "（root: 移動・回転）" : ""}` : "体の部位をクリックしてボーンを選択";
    rootGizmo.setActive(bone === "hips");
  },
});
gizmo.setModel(model);
setPose(pose, false);

// --- VRM: drop to build the box man from it ---
const vrmInfo = $("vrm-info");
const showVrm = $<HTMLInputElement>("show-vrm");
const fromParams = $<HTMLButtonElement>("from-params");
function showSource() {
  vrmInfo.textContent = source
    ? `${source.name}（${source.vrm.label}）から生成。有効マッスル ${model.effective.limits.size} / ${profile.muscleNames.length}`
    : "パラメーターから生成（VRM をビューにドロップすると、その骨格から作ります）";
  showVrm.disabled = !source;
  fromParams.disabled = !source;
  refreshShapeSliders();
}
showVrm.addEventListener("change", () => {
  if (source) source.vrm.scene.visible = showVrm.checked;
});
fromParams.addEventListener("click", () => {
  if (!source) return;
  scene.remove(source.vrm.scene);
  source.vrm.dispose();
  source = undefined;
  rebuild();
  setPose(pose, false);
  showSource();
});
viewport.addEventListener("dragover", (e) => {
  e.preventDefault();
  viewport.classList.add("dragover");
});
viewport.addEventListener("dragleave", () => viewport.classList.remove("dragover"));
viewport.addEventListener("drop", (e) => {
  e.preventDefault();
  viewport.classList.remove("dragover");
  const file = e.dataTransfer?.files[0];
  if (file?.type.startsWith("image/")) void useImage(file);
  else if (file) void useVrm(file);
});
/** Build the box man from a VRM file and show the VRM beside it. */
async function useVrm(file: File) {
  vrmInfo.textContent = `読み込み中: ${file.name}`;
  try {
    const vrm = await loadVrmFromFile(file, profile);
    const skeleton = boxmanSkeletonFromVrm(vrm, profile);
    if (source) {
      scene.remove(source.vrm.scene);
      source.vrm.dispose();
    }
    source = { name: file.name, skeleton, vrm };
    vrm.scene.position.set(VRM_OFFSET_X, 0, 0);
    vrm.scene.visible = showVrm.checked;
    scene.add(vrm.scene);
    rebuild();
    for (const [name, w] of expressions) setExpression(name, w);
    setVrmExpressions(vrmExpressions);
    setLookAt();
    // re-read the pose against the new limits (clamped, warnings for missing bones)
    const diag: Diagnostic[] = [];
    const muscles = parseMusclesObject(pose.muscles, ctx(), diag);
    setPose({ ...pose, muscles }, false, diag);
    showSource();
  } catch (err) {
    vrmInfo.textContent = `読み込み失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
}
showSource();

// --- image: drop a photo to set the shape, pose, expressions and lookAt (§7) ---
let restCache: { model: BoxmanModel; rest: Map<string, Vec3> } | undefined;
/** T-Pose world position of every bone head of the current box man (what the fit aims from). */
function restPositions(): Map<string, Vec3> {
  if (restCache?.model === model) return restCache.rest;
  applyPose(model, {});
  model.scene.updateMatrixWorld(true);
  const rest = new Map<string, Vec3>();
  for (const bone of ["hips", ...profile.bones.map((b) => b.bone)]) {
    const node = model.getBoneNode(bone);
    if (node) {
      const p = node.getWorldPosition(new THREE.Vector3());
      rest.set(bone, [p.x, p.y, p.z]);
    }
  }
  applyPose(model, pose.muscles, pose.root);
  restCache = { model, rest };
  return rest;
}
/** Keep the parameters within the sliders' ranges (in place). Returns the ones changed. */
function clampParams(next: Partial<BoxmanParams>): Array<keyof BoxmanParams> {
  return SHAPE_ROWS.filter(([key, , min, max]) => {
    const v = next[key];
    if (v === undefined) return false;
    next[key] = Math.min(max, Math.max(min, v));
    return next[key] !== v;
  }).map(([key]) => key);
}
/** Set the box man's parameters (from the text, an image or the webcam): a VRM source is dropped. */
function useParams(next: BoxmanParams) {
  clampParams(next);
  if (source) {
    scene.remove(source.vrm.scene);
    source.vrm.dispose();
    source = undefined;
  }
  params = next;
  rebuild();
  showSource();
}
const imageInfo = $("image-info");
const imagePreview = $<HTMLCanvasElement>("image-preview");
function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  return img.decode().then(
    () => img,
    (err: unknown) => {
      URL.revokeObjectURL(url);
      throw err;
    },
  );
}
async function useImage(file: File) {
  imageInfo.textContent = `推定中: ${file.name}（初回はモデルの読み込みに時間がかかります）`;
  try {
    const img = await loadImage(file);
    const { detectImage } = await import("./imagePose/detect");
    const det = await detectImage(img);
    if (!det.pose) throw new Error("人物が見つかりません");
    // body shape -> the box man from the parameters (a VRM source is dropped)
    const shape = estimateShape(det);
    useParams({ ...shape.params });
    // pose: fit to the new box man's T-Pose
    const fit = fitPose(det, { profile, limits: model.effective.limits, rest: restPositions() });
    const warnings: Diagnostic[] = [...shape.warnings, ...fit.warnings].map((message) => ({ severity: "warning", message: `画像: ${message}` }));
    setPose({ profile: profile.id, root: fit.root, muscles: fit.muscles }, false, warnings);
    setExpressions(fit.expressions);
    setLook(fit.look?.yaw ?? 0, fit.look?.pitch ?? 0);
    refreshText();
    imagePreview.hidden = false;
    drawPreview(imagePreview, img, det, fit.hands);
    const found = [det.hands.length ? `手 ${det.hands.length}` : "", det.face ? "顔" : ""].filter(Boolean).join("・");
    imageInfo.textContent = `${file.name}: 体${found ? "・" + found : ""}を検出（警告 ${warnings.length} 件はポーズ欄の下）`;
  } catch (err) {
    imageInfo.textContent = `推定失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- webcam: the pose, expressions and lookAt follow the camera (§7.4) ---
const camVideo = $<HTMLVideoElement>("cam-video");
const camInfo = $("cam-info");
const camStartButton = $<HTMLButtonElement>("cam-start");
const camStopButton = $<HTMLButtonElement>("cam-stop");
const camShapeButton = $<HTMLButtonElement>("cam-shape");
const camMirror = $<HTMLInputElement>("cam-mirror");
const camHands = $<HTMLInputElement>("cam-hands");
const camFace = $<HTMLInputElement>("cam-face");
let camSmoothing = 0.5;
sliderRow($("cam-sliders"), "平滑化（0 = なし）", 0, 0.95, 0.05, camSmoothing, (v) => (camSmoothing = v));
const cam: {
  stream: MediaStream | undefined;
  detector: VideoDetector | undefined;
  running: boolean;
  prev: FitResult | undefined;
  /** last UI refresh (ms) and frames since */
  uiAt: number;
  frames: number;
  lastT: number;
  /** body shape being measured: samples until `until` */
  shape: { until: number; samples: BoxmanParams[] } | undefined;
} = { stream: undefined, detector: undefined, running: false, prev: undefined, uiAt: 0, frames: 0, lastT: 0, shape: undefined };
const CAM_UI_MS = 200;
const showCamMirror = () => camVideo.classList.toggle("mirror", camMirror.checked);
camMirror.addEventListener("change", () => {
  showCamMirror();
  cam.prev = undefined;
});
showCamMirror();

async function camStart() {
  camStartButton.disabled = true;
  camInfo.textContent = "カメラを起動中…";
  try {
    cam.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
    camVideo.srcObject = cam.stream;
    await camVideo.play();
    camVideo.hidden = false;
    camInfo.textContent = "モデルを読み込み中…";
    const { videoDetector } = await import("./imagePose/detect");
    cam.detector = await videoDetector("full");
    cam.running = true;
    cam.prev = undefined;
    cam.uiAt = performance.now();
    cam.frames = 0;
    camStopButton.disabled = false;
    camShapeButton.disabled = false;
    requestAnimationFrame(camFrame);
  } catch (err) {
    camStop();
    camInfo.textContent = `webcam を使えません: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function camStop() {
  cam.running = false;
  for (const t of cam.stream?.getTracks() ?? []) t.stop();
  cam.stream = undefined;
  camVideo.srcObject = null;
  camVideo.hidden = true;
  camStartButton.disabled = false;
  camStopButton.disabled = true;
  camShapeButton.disabled = true;
  cam.shape = undefined;
  // leave the last pose in the text and sliders
  refreshText();
  for (const [name, set] of exprSetters) set(expressions.get(name) ?? 0);
  camInfo.textContent = "停止しました（最後のポーズはそのまま）";
}

function camFrame() {
  if (!cam.running || !cam.detector) return;
  requestAnimationFrame(camFrame);
  const now = performance.now();
  // one detection per new video frame (timestamps must increase)
  if (camVideo.readyState < 2 || now <= cam.lastT) return;
  cam.lastT = now;
  const det = cam.detector.detect(camVideo, now, { hands: camHands.checked, face: camFace.checked });
  cam.frames++;
  let warnings: string[] = [];
  if (det.pose) {
    if (cam.shape) {
      cam.shape.samples.push(estimateShape(det).params);
      if (now >= cam.shape.until) camShapeDone();
    }
    let r = fitPose(det, { profile, limits: model.effective.limits, rest: restPositions() });
    if (camMirror.checked) r = mirrorFit(r, profile);
    r = smoothFit(cam.prev, r, camSmoothing);
    cam.prev = r;
    warnings = r.warnings;
    pose = { profile: profile.id, root: r.root, muscles: r.muscles };
    applyPose(model, pose.muscles, pose.root);
    if (source) applyVrmPose(source.vrm);
    if (camFace.checked) {
      setExpressions(r.expressions, false);
      look.yaw = r.look?.yaw ?? 0;
      look.pitch = r.look?.pitch ?? 0;
      setLookAt();
    }
    editBase = snapshot();
  }
  // the text, sliders and warnings a few times a second
  if (now - cam.uiAt >= CAM_UI_MS) {
    const fps = (cam.frames * 1000) / (now - cam.uiAt);
    cam.uiAt = now;
    cam.frames = 0;
    if (document.activeElement !== poseText) refreshText();
    showDiagnostics(warnings.map((message) => ({ severity: "warning", message: `webcam: ${message}` })));
    for (const [name, set] of exprSetters) set(expressions.get(name) ?? 0);
    lookSetters[0]!.set(look.yaw);
    lookSetters[1]!.set(look.pitch);
    showLook();
    const measuring = cam.shape ? "・体型を測定中" : "";
    camInfo.textContent = `${fps.toFixed(0)} fps（${cam.detector.delegate}）${det.pose ? "" : "・人物が見つかりません"}${measuring}`;
  }
}

/** Average the body shape over the measured frames and rebuild the box man with it. */
function camShapeDone() {
  const samples = cam.shape?.samples ?? [];
  cam.shape = undefined;
  if (!samples.length) return;
  const avg = { ...samples[0]! };
  for (const key of Object.keys(avg) as Array<keyof BoxmanParams>) avg[key] = samples.reduce((a, p) => a + p[key], 0) / samples.length;
  useParams(avg);
  cam.prev = undefined;
}

camStartButton.addEventListener("click", () => void camStart());
camStopButton.addEventListener("click", camStop);
camShapeButton.addEventListener("click", () => {
  cam.shape = { until: performance.now() + 1000, samples: [] };
});

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  source?.vrm.update(clock.getDelta());
  gizmo!.update();
  rootGizmo.update();
  renderer.render(scene, camera);
});
