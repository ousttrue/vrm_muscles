import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { defaultProfile, LOWERARM_TWIST_PROFILE_ID, lowerarmTwistProfile, THUMB3DOF_PROFILE_ID, thumb3dofProfile } from "./muscles/profile";
import { twistBones } from "./muscles/twist";
import {
  defaultContext,
  mergePose,
  parseMusclesObject,
  parsePoseDocument,
  parsePoseText,
  serializePoseJson,
  serializePoseText,
  unusedSections,
  type Diagnostic,
  type FullPose,
  type Pose,
  type PoseContext,
} from "./pose";
import { applyPose, exportVrma, loadVrmFromFile, poseFromVrma, setTwistConstraint, type LoadedModel } from "./vrm/model";
import { isVrma } from "./vrm/vrmaImport";
import { createBoxman } from "./vrm/boxman";
import { MuscleGizmo } from "./gizmo/muscleGizmo";
import { RootGizmo, type RootState } from "./gizmo/rootGizmo";
import { MuscleSliders } from "./ui/muscleSliders";
import { PRESETS } from "./ui/presets";
import { boneLabel } from "./ui/ja";
import { acceptFile, isPoseFile } from "./ui/poseFile";
import type { Quat, Vec3 } from "./muscles/math";

// The page picks the profile: index.html = synkai.default/0.1, lowerarm_twist.html = the lowerarm_twist experiment,
// thumb3dof.html = the 3-DOF thumb experiment.
const PAGE_PROFILES: Readonly<Record<string, typeof defaultProfile>> = { [LOWERARM_TWIST_PROFILE_ID]: lowerarmTwistProfile, [THUMB3DOF_PROFILE_ID]: thumb3dofProfile };
const profile = PAGE_PROFILES[document.body.dataset.profile ?? ""] ?? defaultProfile;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = $("viewport");
const dropHint = $("drop-hint");
const modelInfo = $("model-info");
const selectedInfo = $("selected-bone");
const poseText = $<HTMLTextAreaElement>("pose-text");
const poseJson = $<HTMLTextAreaElement>("pose-json");
const diagList = $("diagnostics");

// --- three.js scene ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// a different background under `npm run dev`, so the dev server is not mistaken for the deployed demo
scene.background = new THREE.Color(import.meta.env.DEV ? 0x3a2f45 : 0x303236);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
camera.position.set(0, 1.3, 3.2); // in front of the model (faces +Z)
const controls = new OrbitControls(camera, renderer.domElement);
// Left button is reserved for the gizmos; middle = pan, right = rotate, wheel = zoom.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.target.set(0, 1.0, 0);
controls.update();

scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
const dir = new THREE.DirectionalLight(0xffffff, 1.5);
dir.position.set(1, 2, 3);
scene.add(dir);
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

// --- state: a single Pose; every view is derived from it ---
let model: LoadedModel | undefined;
let pose: FullPose = { profile: profile.id, muscles: {} };
/** What an edited text / JSON is laid over: the pose before the edit, so that each keystroke starts from it. */
let editBase = pose;
let activeTab: "text" | "json" = "text";

function context(): PoseContext {
  return model ? { profile, limits: model.effective.limits } : defaultContext(profile);
}

type Source = "text" | "json" | "gizmo" | "slider" | "load";

/** Replace the pose and refresh every view except the one the change came from. */
function setPose(next: FullPose, source: Source, diagnostics: readonly Diagnostic[] = []) {
  pose = next;
  if (source !== "text" && source !== "json") editBase = pose;
  const ctx = context();
  if (source !== "text") poseText.value = serializePoseText(pose, ctx);
  if (source !== "json") poseJson.value = serializePoseJson(pose, ctx);
  sliders.setValues(pose.muscles);
  showDiagnostics([...(model?.diagnostics ?? []), ...diagnostics]);
  if (model) applyPose(model, pose.muscles, pose.root);
}

/** Lay a parsed document over `base`. The sections this demo has no view for are reported and dropped. */
function setParsed(base: FullPose, r: { pose: Pose; diagnostics: readonly Diagnostic[] }, source: Source) {
  const { expressions, lookAt, body, ...shown } = r.pose;
  setPose(mergePose(base, shown), source, [...r.diagnostics, ...unusedSections(r.pose, "テキスト・JSON から読みましたが、このデモではまだ反映しません")]);
}

function setMuscle(name: string, deg: number, source: Source) {
  const muscles = { ...pose.muscles };
  if (deg === 0) delete muscles[name];
  else muscles[name] = deg;
  setPose({ ...pose, muscles }, source);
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

// --- editors (text / JSON, synced both ways) ---
poseText.addEventListener("input", () => {
  setParsed(editBase, parsePoseDocument(poseText.value, context()), "text");
});
poseJson.addEventListener("input", () => {
  setParsed(editBase, parsePoseDocument(poseJson.value, context()), "json");
});
// Re-format the edited view when it loses focus, so it shows the clamped / normalized result.
poseText.addEventListener("blur", () => {
  editBase = pose;
  poseText.value = serializePoseText(pose, context());
});
poseJson.addEventListener("blur", () => {
  editBase = pose;
  const hasError = parsePoseDocument(poseJson.value, context()).diagnostics.some((d) => d.severity === "error");
  if (!hasError) poseJson.value = serializePoseJson(pose, context());
});

for (const btn of document.querySelectorAll<HTMLButtonElement>(".tabs [data-tab]")) {
  btn.addEventListener("click", () => {
    activeTab = btn.dataset.tab === "json" ? "json" : "text";
    for (const b of document.querySelectorAll(".tabs [data-tab]")) b.classList.toggle("active", b === btn);
    poseText.hidden = activeTab !== "text";
    poseJson.hidden = activeTab !== "json";
  });
}

$("copy").addEventListener("click", async () => {
  const text = activeTab === "text" ? serializePoseText(pose, context()) : serializePoseJson(pose, context());
  await navigator.clipboard.writeText(text);
});

$("paste").addEventListener("click", async () => {
  let text: string;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    showDiagnostics([{ severity: "error", message: "クリップボードを読めませんでした（ブラウザの許可を確認してください）" }]);
    return;
  }
  setParsed(pose, parsePoseDocument(text, context()), "load");
});

/** A pose file (text or JSON) dropped on the view or on the text boxes. */
const usePoseFile = async (file: File) => setParsed(pose, parsePoseDocument(await file.text(), context()), "load");
for (const box of [poseText, poseJson]) acceptFile(box, (file) => void usePoseFile(file));

$("vrma").addEventListener("click", () => {
  if (!model) return;
  const blob = new Blob([exportVrma(model, pose.muscles, pose.root)], { type: "model/gltf-binary" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "pose.vrma";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$("reset-root").addEventListener("click", () => {
  setPose({ profile: pose.profile, muscles: pose.muscles }, "load");
});

// --- presets ---
const presetBox = $("presets");
const partialPresetBox = $("partial-presets");
function buildPresets() {
  presetBox.replaceChildren();
  partialPresetBox.replaceChildren();
  const add = (name: string, apply: () => void, box = presetBox) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.addEventListener("click", apply);
    box.appendChild(b);
  };
  const withRoot = (muscles: Record<string, number>): FullPose => ({ profile: profile.id, muscles, ...(pose.root ? { root: pose.root } : {}) });
  for (const p of PRESETS) {
    add(p.name, () => {
      const r = parsePoseText(p.text, context());
      const { root, ...rest } = r.pose; // presets keep the current root
      setPose(mergePose(pose, rest), "load", r.diagnostics);
    }, p.partial ? partialPresetBox : presetBox);
  }
  for (const p of model?.extension.poses ?? []) {
    add(`${p.name}（モデル）`, () => {
      const diag: Diagnostic[] = [];
      const muscles = parseMusclesObject(p.muscles, context(), diag);
      setPose(withRoot(muscles), "load", diag);
    });
  }
}

// --- sliders ---
const sliders = new MuscleSliders(
  $("sliders"),
  (name, deg) => setMuscle(name, deg, "slider"),
  (bone) => {
    if (gizmo.selectedBone !== bone) gizmo.select(bone);
  },
);

// --- gizmos (root first: its pointerdown runs before the muscle gizmo's joint picking) ---
const currentRoot = (): RootState | undefined => {
  const hips = model?.getBoneNode("hips");
  if (!hips) return undefined;
  const p = hips.getWorldPosition(new THREE.Vector3());
  return {
    position: pose.root?.position ?? ([p.x, p.y, p.z] as Vec3),
    rotation: pose.root?.rotation ?? ([0, 0, 0, 1] as Quat),
  };
};
const rootGizmo = new RootGizmo({
  camera,
  dom: viewport,
  scene,
  getRoot: currentRoot,
  onChange: (root) => setPose({ ...pose, root: { position: root.position, rotation: root.rotation } }, "gizmo"),
  onDragState: (dragging) => (controls.enabled = !dragging),
});
const gizmo = new MuscleGizmo({
  camera,
  dom: viewport,
  scene,
  getValues: () => pose.muscles,
  onChange: (name, deg) => setMuscle(name, deg, "gizmo"),
  onDragState: (dragging) => (controls.enabled = !dragging),
  onSelect: (bone) => {
    selectedInfo.textContent = bone
      ? `選択中: ${boneLabel(bone, profile)}${bone === "hips" ? "（root: 移動・回転）" : ""}`
      : "体の部位をクリックしてボーンを選択";
    rootGizmo.setActive(bone === "hips");
    sliders.focusBone(bone);
  },
});

// --- drag & drop loading ---
viewport.addEventListener("dragover", (e) => {
  e.preventDefault();
  viewport.classList.add("dragover");
});
viewport.addEventListener("dragleave", () => viewport.classList.remove("dragover"));
viewport.addEventListener("drop", async (e) => {
  e.preventDefault();
  viewport.classList.remove("dragover");
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  if (isPoseFile(file)) return void usePoseFile(file);
  // A .vrma sets the pose to its first frame; anything else is loaded as a VRM.
  const buf = await file.arrayBuffer();
  if (isVrma(buf)) {
    if (!model) return;
    try {
      const r = poseFromVrma(model, buf, pose.muscles);
      setPose({ profile: profile.id, muscles: r.muscles, root: r.root }, "load", r.diagnostics);
    } catch (err) {
      showDiagnostics([{ severity: "error", message: `VRMA 読み込み失敗: ${err instanceof Error ? err.message : String(err)}` }]);
    }
    return;
  }
  modelInfo.textContent = `読み込み中: ${file.name}`;
  try {
    const loaded = await loadVrmFromFile(file, profile);
    const prevHipsY = model?.restHipsPosition.y;
    setModel(loaded, file.name);
    dropHint.hidden = true;
    // Keep the current pose: muscles are re-read against the new model's limits (clamped, warnings for
    // disabled / missing bones); the root position is scaled by the ratio of the hips heights.
    // The model's own poses (e.g. "rest") stay available as preset buttons.
    const diag: Diagnostic[] = [];
    const muscles = parseMusclesObject(pose.muscles, context(), diag);
    let root = pose.root;
    if (root?.position && prevHipsY && prevHipsY > 1e-6) {
      const k = loaded.restHipsPosition.y / prevHipsY;
      root = { ...root, position: [root.position[0] * k, root.position[1] * k, root.position[2] * k] };
    }
    setPose({ ...pose, muscles, ...(root ? { root } : {}) }, "load", diag);
  } catch (err) {
    modelInfo.textContent = `読み込み失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
});

// --- loop ---
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  model?.update(dt);
  gizmo.update();
  rootGizmo.update();
  renderer.render(scene, camera);
});

/** Swap the displayed model (box man or VRM) and rebuild the model-dependent UI. */
function setModel(next: LoadedModel, name: string) {
  if (model) {
    scene.remove(model.scene);
    model.dispose();
  }
  model = next;
  const m = next;
  scene.add(m.scene);
  setTwistConstraint(m, profile, twistConstraint);
  sliders.build(m.effective.profile, m.effective.limits, (b) => !!m.getBoneNode(b));
  gizmo.setModel(m);
  buildPresets();
  modelInfo.textContent = `${name} — ${m.label}、有効マッスル ${m.effective.limits.size} / ${profile.muscleNames.length}${m.extension.present ? "（拡張あり）" : ""}`;
  showTwistSetup(m);
}

// --- lowerarm_twist page: VRMC_node_constraint on / off ---
// Off: the twist bone has its own ring. On: driven as a VRM (no twist bone): the hand gets a roll ring
// and the roll propagates to the forearm by the roll constraint.
let twistConstraint = false;
const twistSwitch = document.getElementById("twist-constraint") as HTMLInputElement | null;
twistSwitch?.addEventListener("change", () => {
  twistConstraint = twistSwitch.checked;
  if (!model) return;
  const m = model;
  const selected = gizmo.selectedBone;
  setTwistConstraint(m, profile, twistConstraint);
  sliders.build(m.effective.profile, m.effective.limits, (b) => !!m.getBoneNode(b));
  gizmo.setModel(m);
  // keep the selection if the bone still has rings (the twist bone has none in the constraint mode)
  if (selected && (selected === "hips" || m.effective.profile.boneMap.has(selected))) gizmo.select(selected);
  setPose(pose, "load");
});

/** lowerarm_twist page: what was generated on the loaded VRM (helper nodes, weights, constraints). */
function showTwistSetup(m: LoadedModel) {
  const box = document.getElementById("twist-setup");
  if (!box) return;
  const t = m.lowerArmTwist;
  const summary = box.querySelector("ul")!;
  const json = box.querySelector("pre")!;
  const caption = box.querySelector<HTMLElement>(".twist-excerpt-caption");
  if (caption) caption.hidden = !t;
  if (!t) {
    summary.replaceChildren(
      Object.assign(document.createElement("li"), {
        textContent: m.vrm ? "前腕のボーンが見つからず、セットアップできませんでした" : "ボックスマン: LowerArmTwist ボーンを直接持っています（VRM をドロップすると代替セットアップを表示）",
      }),
    );
    json.textContent = "";
    (box as HTMLDetailsElement).open = false;
    return;
  }
  summary.replaceChildren(...t.summary.map((s) => Object.assign(document.createElement("li"), { textContent: s })));
  // what the setup adds to the model's glTF JSON (excerpt), shown open when a VRM is loaded
  json.textContent = t.gltfExcerpt;
  (box as HTMLDetailsElement).open = true;
}

// Show the box man until a VRM is dropped.
setModel(
  createBoxman(profile),
  twistBones(profile).length > 0
    ? "（VRM をドロップすると置き換え。lowerarm_twist ノードの追加、ウェイトの再配分、VRMC_node_constraint の設定を自動で行います。自前の twist ボーンがあればそれを使います）"
    : "（VRM をドロップすると置き換え）",
);
setPose(pose, "load");
