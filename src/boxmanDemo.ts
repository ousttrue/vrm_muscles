import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { defaultProfile as profile } from "./muscles/profile";
import { parseMusclesObject, parsePoseText, serializePoseText, type Diagnostic, type Pose, type PoseContext } from "./pose";
import { applyPose, loadVrmFromFile, type LoadedModel } from "./vrm/model";
import { boxmanBodyScale, boxmanParams, createBoxman, type BoxmanModel, type BoxmanParams, type BoxmanSkeleton } from "./vrm/boxman";
import { boxmanSkeletonFromVrm } from "./vrm/boxmanFromVrm";
import { eyeAngles, type ExpressionPreset } from "./vrm/boxmanFace";
import { MuscleGizmo } from "./gizmo/muscleGizmo";
import { RootGizmo, type RootState } from "./gizmo/rootGizmo";
import { PRESETS } from "./ui/presets";
import type { Quat, Vec3 } from "./muscles/math";

/**
 * box man demo (boxman/README.md): body shape on the left, pose (text) / expressions / lookAt on the
 * right, the box man in the middle. Dropping a VRM builds the box man from its skeleton (§4), and the
 * VRM can be shown beside it with the same pose, expressions and lookAt.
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
let pose: Pose = { profile: profile.id, muscles: {} };
const expressions = new Map<ExpressionPreset, number>();
const look = { yaw: 0, pitch: 0 };
/** Muscle limits: the box man's (from a VRM: its bones and SYNKAI_tpose_muscles overrides). */
const ctx = (): PoseContext => ({ profile, limits: model.effective.limits });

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

function setPose(next: Pose, fromText: boolean, diagnostics: readonly Diagnostic[] = []) {
  pose = next;
  if (!fromText) poseText.value = serializePoseText(pose, ctx());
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
});

// --- right: pose ---
poseText.addEventListener("input", () => {
  const r = parsePoseText(poseText.value, ctx());
  setPose(r.pose, true, r.diagnostics);
});
poseText.addEventListener("blur", () => (poseText.value = serializePoseText(pose, ctx())));
const presetBox = $("presets");
for (const p of PRESETS) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: p.name });
  b.addEventListener("click", () => {
    const r = parsePoseText(p.text, ctx());
    setPose(pose.root ? { ...r.pose, root: pose.root } : r.pose, false, r.diagnostics);
  });
  presetBox.appendChild(b);
}

// --- right: expressions ---
const EXPRESSION_GROUPS: Array<[string, ExpressionPreset[]]> = [
  ["感情", ["happy", "angry", "sad", "relaxed", "surprised"]],
  ["口", ["aa", "ih", "ou", "ee", "oh"]],
  ["まばたき", ["blink", "blinkLeft", "blinkRight"]],
  ["視線（lookAt の type が expression のとき用）", ["lookUp", "lookDown", "lookLeft", "lookRight"]],
];
const exprBox = $("expression-sliders");
const exprSetters: Array<(v: number) => void> = [];
for (const [group, names] of EXPRESSION_GROUPS) {
  exprBox.appendChild(Object.assign(document.createElement("div"), { className: "value-group", textContent: group }));
  for (const name of names) {
    const row = sliderRow(exprBox, name, 0, 1, 0.01, 0, (v) => {
      expressions.set(name, v);
      setExpression(name, v);
    });
    exprSetters.push(row.set);
  }
}
$("expression-reset").addEventListener("click", () => {
  for (const name of expressions.keys()) setExpression(name, 0);
  expressions.clear();
  for (const set of exprSetters) set(0);
});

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
  }),
  sliderRow(lookBox, "pitch（+ = 上）", -90, 90, 1, 0, (v) => {
    look.pitch = v;
    setLookAt();
    showLook();
  }),
];
$("lookat-reset").addEventListener("click", () => {
  look.yaw = look.pitch = 0;
  for (const s of lookSetters) s.set(0);
  setLookAt();
  showLook();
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
    selectedInfo.textContent = bone ? `選択中: ${bone}${bone === "hips" ? "（root: 移動・回転）" : ""}` : "体の部位をクリックしてボーンを選択";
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
  if (file) void useVrm(file);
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

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  source?.vrm.update(clock.getDelta());
  gizmo!.update();
  rootGizmo.update();
  renderer.render(scene, camera);
});
