import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { defaultProfile as profile } from "./muscles/profile";
import { applyPose, loadVrmFromFile, type LoadedModel } from "./vrm/model";
import { createBoxman } from "./vrm/boxman";
import { ANCHOR_SHAPES, EXPRESSION_PRESETS } from "./vrm/boxmanFace";
import { ARKIT_BLENDSHAPES, anchorWeight, mirrorFaceAnchor, type ArkitBlendshape, type FaceAnchorWeights } from "./faceAnchor/arkit";
import { anchorLookAt, anchorToExpressions, anchorToVrm, hasArkitExpressions } from "./faceAnchor/convert";

/**
 * faceanchor demo (faceanchor/README.md): ARKit's 52 blendshape weights (sliders, samples or the webcam) on
 * two box men, one by the weights as they are, one by the VRM expressions and lookAt made from them, and on
 * a dropped VRM.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const viewport = $("viewport");

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
viewport.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x303236);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
const light = new THREE.DirectionalLight(0xffffff, 1.5);
light.position.set(1, 2, 3);
scene.add(light);
const camera = new THREE.PerspectiveCamera(20, 1, 0.05, 100);
const controls = new OrbitControls(camera, renderer.domElement);
const resize = () => {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
};
new ResizeObserver(resize).observe(viewport);
resize();

// --- the figures, side by side: their heads at the same height ---
const HEAD_Y = 1.4;
const SPACING = 0.55;
const ARMS_DOWN = { "leftUpperArm.abduction": -75, "rightUpperArm.abduction": -75 };
const direct = createBoxman(profile);
const converted = createBoxman(profile);
interface Figure {
  model: LoadedModel;
  label: HTMLElement;
}
const figures: Figure[] = [
  { model: direct, label: $("label-anchor") },
  { model: converted, label: $("label-expression") },
];
let vrm: LoadedModel | undefined;
function place() {
  figures.forEach(({ model }, i) => {
    const head = model.getBoneNode("head");
    model.scene.position.set(0, 0, 0);
    model.scene.updateMatrixWorld(true);
    const y = head ? head.getWorldPosition(new THREE.Vector3()).y : HEAD_Y;
    model.scene.position.set((i - (figures.length - 1) / 2) * SPACING, HEAD_Y - y, 0);
  });
}
for (const { model } of figures) {
  applyPose(model, ARMS_DOWN);
  scene.add(model.scene);
}
place();
/** Look at the heads from the front, all of them in view. */
function frameHeads() {
  const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const half = Math.max(0.35, (figures.length * SPACING) / 2 / Math.max(camera.aspect, 0.1));
  controls.target.set(0, HEAD_Y + 0.08, 0);
  camera.position.set(0, HEAD_Y + 0.1, 0.1 + half / halfTan);
  controls.update();
}
frameHeads();

// --- the converted weights, shown ---
const convertedBox = $("converted");
const meters = new Map<string, { bar: HTMLInputElement; num: HTMLElement }>();
for (const name of EXPRESSION_PRESETS.filter((n) => !/^(look|blink$|relaxed$)/.test(n))) {
  const row = Object.assign(document.createElement("div"), { className: "value-row" });
  const bar = Object.assign(document.createElement("input"), { type: "range", min: "0", max: "1", step: "0.01", value: "0", disabled: true });
  const num = Object.assign(document.createElement("span"), { textContent: "0.00" });
  row.append(Object.assign(document.createElement("span"), { className: "value-name", textContent: name }), bar, num);
  convertedBox.appendChild(row);
  meters.set(name, { bar, num });
}
const lookText = $("converted-look");

function show(w: FaceAnchorWeights) {
  // as they are
  direct.setFaceAnchor(w);
  // as VRM expressions and lookAt
  const e = anchorToExpressions(w);
  const look = anchorLookAt(w);
  for (const name of EXPRESSION_PRESETS) converted.setExpression(name, e[name] ?? 0);
  converted.setLookAt(look.yaw, look.pitch);
  for (const [name, { bar, num }] of meters) {
    const v = e[name as keyof typeof e] ?? 0;
    bar.value = String(v);
    num.textContent = v.toFixed(2);
  }
  lookText.textContent = `lookAt: yaw ${look.yaw.toFixed(0)}°（+ = モデルの左）、pitch ${look.pitch.toFixed(0)}°（+ = 上）`;
  const manager = vrm?.vrm?.expressionManager;
  if (manager) {
    const names = Object.keys(manager.expressionMap);
    const v = anchorToVrm(w, names);
    for (const n of names) manager.setValue(n, v[n] ?? 0);
  }
  const lookAt = vrm?.vrm?.lookAt;
  if (lookAt) {
    lookAt.yaw = look.yaw;
    lookAt.pitch = -look.pitch; // three-vrm: pitch > 0 = down
  }
}

// --- the 52 weights: sliders and samples ---
const weights: Record<string, number> = {};
const setters = new Map<ArkitBlendshape, (v: number) => void>();
const shown = new Set<string>([...ANCHOR_SHAPES, "mouthClose"]);
const sliderBox = $("anchor-sliders");
for (const [title, prefixes] of [
  ["目", ["eye"]],
  ["眉", ["brow"]],
  ["顎・口", ["jaw", "mouth"]],
  ["頬・鼻・舌", ["cheek", "nose", "tongue"]],
] as const) {
  sliderBox.appendChild(Object.assign(document.createElement("div"), { className: "value-group", textContent: title }));
  for (const name of ARKIT_BLENDSHAPES.filter((n) => prefixes.some((p) => n.startsWith(p)))) {
    const row = Object.assign(document.createElement("label"), { className: "value-row" });
    const label = Object.assign(document.createElement("span"), { className: "value-name", textContent: name as string, title: name as string });
    if (!shown.has(name) && !name.startsWith("eyeLook")) {
      label.style.opacity = "0.5";
      label.title = `${name}（box マンには出ません）`;
    }
    const range = Object.assign(document.createElement("input"), { type: "range", min: "0", max: "1", step: "0.01", value: "0" });
    const num = Object.assign(document.createElement("span"), { textContent: "0.00" });
    const set = (v: number) => {
      range.value = String(v);
      num.textContent = v.toFixed(2);
    };
    range.addEventListener("input", () => {
      weights[name] = Number(range.value);
      num.textContent = weights[name].toFixed(2);
      show(weights);
    });
    row.append(label, range, num);
    sliderBox.appendChild(row);
    setters.set(name, set);
  }
}
function setWeights(w: FaceAnchorWeights) {
  for (const [name, set] of setters) {
    weights[name] = anchorWeight(w, name);
    set(weights[name]);
  }
  show(weights);
}
const SAMPLES: Array<[string, FaceAnchorWeights]> = [
  ["真顔", {}],
  ["笑顔", { mouthSmileLeft: 0.9, mouthSmileRight: 0.9, eyeSquintLeft: 0.4, eyeSquintRight: 0.4, cheekSquintLeft: 0.5, cheekSquintRight: 0.5 }],
  ["左だけウインク", { eyeBlinkLeft: 1, mouthSmileLeft: 0.6 }],
  ["驚き", { browInnerUp: 0.9, browOuterUpLeft: 0.8, browOuterUpRight: 0.8, eyeWideLeft: 0.9, eyeWideRight: 0.9, jawOpen: 0.5 }],
  ["怒り", { browDownLeft: 0.9, browDownRight: 0.9, mouthFrownLeft: 0.4, mouthFrownRight: 0.4, eyeSquintLeft: 0.5, eyeSquintRight: 0.5 }],
  ["あ", { jawOpen: 0.8 }],
  ["お", { jawOpen: 0.5, mouthFunnel: 0.8 }],
  ["う", { jawOpen: 0.1, mouthPucker: 0.9 }],
  ["左を見る", { eyeLookOutLeft: 0.8, eyeLookInRight: 0.8 }],
  ["左の眉だけ上げる", { browOuterUpLeft: 1 }],
];
for (const [name, w] of SAMPLES) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: name });
  b.addEventListener("click", () => setWeights(w));
  $("samples").appendChild(b);
}
setWeights({});

// --- VRM ---
const vrmInfo = $("vrm-info");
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
async function useVrm(file: File) {
  vrmInfo.textContent = `読み込み中: ${file.name}`;
  try {
    const next = await loadVrmFromFile(file, profile);
    if (vrm) {
      scene.remove(vrm.scene);
      vrm.dispose();
      figures.pop();
    }
    vrm = next;
    const label = $("label-vrm");
    label.hidden = false;
    label.textContent = file.name;
    figures.push({ model: vrm, label });
    applyPose(vrm, ARMS_DOWN);
    scene.add(vrm.scene);
    place();
    frameHeads();
    const perfect = hasArkitExpressions(Object.keys(vrm.vrm?.expressionManager?.expressionMap ?? {}));
    vrmInfo.textContent = `${file.name}（${vrm.label}）: ${perfect ? "52 個の expression（BrowDownLeft など）があるので、そのまま入れます（§4）" : "プリセットの expression に変換して入れます（§3）"}`;
    show(weights);
  } catch (err) {
    vrmInfo.textContent = `読み込み失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// --- webcam ---
const video = $<HTMLVideoElement>("cam-video");
const camInfo = $("cam-info");
const camStart = $<HTMLButtonElement>("cam-start");
const camStop = $<HTMLButtonElement>("cam-stop");
const camMirror = $<HTMLInputElement>("cam-mirror");
const showMirror = () => video.classList.toggle("mirror", camMirror.checked);
camMirror.addEventListener("change", showMirror);
showMirror();
let stream: MediaStream | undefined;
let detect: ((video: HTMLVideoElement, timestampMs: number) => Record<string, number> | undefined) | undefined;
let lastT = 0;
let running = false;
function stop(message: string) {
  running = false;
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = undefined;
  video.srcObject = null;
  video.hidden = true;
  camStart.disabled = false;
  camStop.disabled = true;
  camInfo.textContent = message;
}
function frame() {
  if (!running || !detect) return;
  requestAnimationFrame(frame);
  const now = performance.now();
  if (video.readyState < 2 || now <= lastT) return;
  lastT = now;
  const w = detect(video, now);
  camInfo.textContent = w ? "顔を追跡中" : "顔が見つかりません";
  if (w) setWeights(camMirror.checked ? mirrorFaceAnchor(w) : w);
}
camStart.addEventListener("click", () => {
  camStart.disabled = true;
  void (async () => {
    try {
      camInfo.textContent = "カメラを起動中…";
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
      video.srcObject = stream;
      await video.play();
      video.hidden = false;
      camInfo.textContent = "モデルを読み込み中…";
      detect ??= await (await import("./imagePose/detect")).faceVideoDetector();
      running = true;
      camStop.disabled = false;
      frame();
    } catch (err) {
      stop(`webcam を使えません: ${err instanceof Error ? err.message : String(err)}`);
    }
  })();
});
camStop.addEventListener("click", () => stop("停止しました（最後の顔はそのまま）"));

const clock = new THREE.Clock();
const at = new THREE.Vector3();
renderer.setAnimationLoop(() => {
  vrm?.update(clock.getDelta());
  renderer.render(scene, camera);
  for (const { model, label } of figures) {
    model.getBoneNode("head")?.getWorldPosition(at);
    at.y += 0.34;
    at.project(camera);
    label.style.left = `${((at.x + 1) / 2) * viewport.clientWidth}px`;
    label.style.top = `${((1 - at.y) / 2) * viewport.clientHeight}px`;
  }
});
