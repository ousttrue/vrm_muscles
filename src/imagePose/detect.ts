import { FaceLandmarker, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
// served from this site (no CDN): Vite copies them into the build
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import type { Detection, Pt2 } from "./fit";
import type { Vec3 } from "../muscles/math";

/**
 * MediaPipe Tasks Vision: pose, hands and face from an image (boxman/README.md §7). Loaded on demand (dynamic
 * import) so the other pages do not carry it.
 *
 * MediaPipe sends usage metrics to Google (docs/dependency-audit.md, audit 3); the page's CSP
 * (connect-src 'self') blocks them. Images and landmarks never leave the browser.
 *
 * The models are not in the repository: `npm run models` puts them in public/mediapipe/.
 */

/** heavy: the most accurate (images). full: lighter (for video, later). */
export type PoseModel = "heavy" | "full";

interface Landmarkers {
  pose: PoseLandmarker;
  hand: HandLandmarker;
  face: FaceLandmarker;
}

const cache = new Map<PoseModel, Promise<Landmarkers>>();
const modelUrl = (file: string) => `${import.meta.env.BASE_URL}mediapipe/${file}`;

async function create(poseModel: PoseModel): Promise<Landmarkers> {
  const fileset = { wasmLoaderPath, wasmBinaryPath };
  const base = (file: string) => ({ modelAssetPath: modelUrl(file), delegate: "CPU" as const });
  try {
    const [pose, hand, face] = await Promise.all([
      PoseLandmarker.createFromOptions(fileset, { baseOptions: base(`pose_landmarker_${poseModel}.task`), runningMode: "IMAGE", numPoses: 1 }),
      HandLandmarker.createFromOptions(fileset, { baseOptions: base("hand_landmarker.task"), runningMode: "IMAGE", numHands: 2 }),
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: base("face_landmarker.task"),
        runningMode: "IMAGE",
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }),
    ]);
    return { pose, hand, face };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/fetch model|404/i.test(msg)) throw new Error(`MediaPipe のモデルが読めません（npm run models で取得します）: ${msg}`);
    throw err;
  }
}

function landmarkers(poseModel: PoseModel): Promise<Landmarkers> {
  let p = cache.get(poseModel);
  if (!p) {
    p = create(poseModel);
    p.catch(() => cache.delete(poseModel));
    cache.set(poseModel, p);
  }
  return p;
}

/** Find one person (pose, hands, face) in an image. */
export async function detectImage(image: HTMLImageElement, poseModel: PoseModel = "heavy"): Promise<Detection> {
  const lm = await landmarkers(poseModel);
  const width = image.naturalWidth, height = image.naturalHeight;
  const toPx = (p: { x: number; y: number }): Pt2 => [p.x * width, p.y * height];
  const toV = (p: { x: number; y: number; z: number }): Vec3 => [p.x, p.y, p.z];

  const pose = lm.pose.detect(image);
  const hands = lm.hand.detect(image);
  const face = lm.face.detect(image);

  const det: Detection = { image: { width, height }, hands: [] };
  const pImg = pose.landmarks[0], pWorld = pose.worldLandmarks[0];
  if (pImg && pWorld) {
    det.pose = { world: pWorld.map(toV), image: pImg.map(toPx), visibility: pImg.map((p) => p.visibility ?? 0) };
  }
  det.hands = hands.landmarks.flatMap((img, i) => {
    const world = hands.worldLandmarks[i];
    if (!world) return [];
    const label = hands.handedness[i]?.[0]?.categoryName;
    return [{ world: world.map(toV), image: img.map(toPx), ...(label === "Left" ? { handedness: "left" as const } : label === "Right" ? { handedness: "right" as const } : {}) }];
  });
  const fImg = face.faceLandmarks[0];
  if (fImg) {
    const blendshapes: Record<string, number> = {};
    for (const c of face.faceBlendshapes[0]?.categories ?? []) blendshapes[c.categoryName] = c.score;
    const matrix = face.facialTransformationMatrixes[0]?.data;
    det.face = { image: fImg.map(toPx), blendshapes, ...(matrix ? { matrix } : {}) };
  }
  return det;
}
