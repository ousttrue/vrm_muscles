import { FaceLandmarker, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
// served from this site (no CDN): Vite copies them into the build
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import type { Detection, Pt2 } from "./fit";
import type { Vec3 } from "../muscles/math";

/**
 * MediaPipe Tasks Vision: pose, hands and face from an image or video frames (boxman/README.md §7). Loaded on demand (dynamic
 * import) so the other pages do not carry it.
 *
 * MediaPipe sends usage metrics to Google (docs/dependency-audit.md, audit 3); the page's CSP
 * (connect-src 'self') blocks them. Images and landmarks never leave the browser.
 *
 * The models are not in the repository: `npm run models` puts them in public/mediapipe/.
 */

/** heavy: the most accurate (images). full: lighter (video). */
export type PoseModel = "heavy" | "full";

interface Landmarkers {
  pose: PoseLandmarker;
  hand: HandLandmarker;
  face: FaceLandmarker;
  delegate: "GPU" | "CPU";
}

type Mode = "IMAGE" | "VIDEO";
const cache = new Map<string, Promise<Landmarkers>>();
const modelUrl = (file: string) => `${import.meta.env.BASE_URL}mediapipe/${file}`;

async function create(poseModel: PoseModel, mode: Mode, delegate: "GPU" | "CPU"): Promise<Landmarkers> {
  const fileset = { wasmLoaderPath, wasmBinaryPath };
  const base = (file: string) => ({ modelAssetPath: modelUrl(file), delegate });
  try {
    const [pose, hand, face] = await Promise.all([
      PoseLandmarker.createFromOptions(fileset, { baseOptions: base(`pose_landmarker_${poseModel}.task`), runningMode: mode, numPoses: 1 }),
      HandLandmarker.createFromOptions(fileset, { baseOptions: base("hand_landmarker.task"), runningMode: mode, numHands: 2 }),
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: base("face_landmarker.task"),
        runningMode: mode,
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }),
    ]);
    return { pose, hand, face, delegate };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/fetch model|404/i.test(msg)) throw new Error(`MediaPipe のモデルが読めません（npm run models で取得します）: ${msg}`);
    throw err;
  }
}

/** Images: CPU (one frame, no hurry). Video: GPU, else CPU. */
function landmarkers(poseModel: PoseModel, mode: Mode): Promise<Landmarkers> {
  const key = `${poseModel}/${mode}`;
  let p = cache.get(key);
  if (!p) {
    p = mode === "IMAGE" ? create(poseModel, mode, "CPU") : create(poseModel, mode, "GPU").catch(() => create(poseModel, mode, "CPU"));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

type PoseResult = ReturnType<PoseLandmarker["detect"]>;
type HandResult = ReturnType<HandLandmarker["detect"]>;
type FaceResult = ReturnType<FaceLandmarker["detect"]>;

function toDetection(width: number, height: number, pose: PoseResult, hands?: HandResult, face?: FaceResult): Detection {
  const toPx = (p: { x: number; y: number }): Pt2 => [p.x * width, p.y * height];
  const toV = (p: { x: number; y: number; z: number }): Vec3 => [p.x, p.y, p.z];
  const det: Detection = { image: { width, height }, hands: [] };
  const pImg = pose.landmarks[0], pWorld = pose.worldLandmarks[0];
  if (pImg && pWorld) {
    det.pose = { world: pWorld.map(toV), image: pImg.map(toPx), visibility: pImg.map((p) => p.visibility ?? 0) };
  }
  if (hands) {
    det.hands = hands.landmarks.flatMap((img, i) => {
      const world = hands.worldLandmarks[i];
      if (!world) return [];
      const label = hands.handedness[i]?.[0]?.categoryName;
      return [{ world: world.map(toV), image: img.map(toPx), ...(label === "Left" ? { handedness: "left" as const } : label === "Right" ? { handedness: "right" as const } : {}) }];
    });
  }
  const fImg = face?.faceLandmarks[0];
  if (face && fImg) {
    const blendshapes: Record<string, number> = {};
    for (const c of face.faceBlendshapes[0]?.categories ?? []) blendshapes[c.categoryName] = c.score;
    const matrix = face.facialTransformationMatrixes[0]?.data;
    det.face = { image: fImg.map(toPx), blendshapes, ...(matrix ? { matrix } : {}) };
  }
  return det;
}

/** Find one person (pose, hands, face) in an image. */
export async function detectImage(image: HTMLImageElement, poseModel: PoseModel = "heavy"): Promise<Detection> {
  const lm = await landmarkers(poseModel, "IMAGE");
  return toDetection(image.naturalWidth, image.naturalHeight, lm.pose.detect(image), lm.hand.detect(image), lm.face.detect(image));
}

/** Video: the face's blendshapes only (faceanchor.html); undefined while no face is seen. */
export async function faceVideoDetector(): Promise<(video: HTMLVideoElement, timestampMs: number) => Record<string, number> | undefined> {
  const make = (delegate: "GPU" | "CPU") =>
    FaceLandmarker.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      { baseOptions: { modelAssetPath: modelUrl("face_landmarker.task"), delegate }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true },
    );
  const lm = await make("GPU").catch(() => make("CPU"));
  return (video, t) => {
    const found = lm.detectForVideo(video, t).faceBlendshapes[0];
    return found && Object.fromEntries(found.categories.map((c) => [c.categoryName, c.score]));
  };
}

/** Video: landmarkers that track from frame to frame (timestamps must increase). */
export interface VideoDetector {
  /** "GPU" or "CPU" (when the GPU delegate failed). */
  delegate: "GPU" | "CPU";
  /** One frame; hands and face only when asked (they cost time). */
  detect(video: HTMLVideoElement, timestampMs: number, opts: { hands: boolean; face: boolean }): Detection;
}

export async function videoDetector(poseModel: PoseModel = "full"): Promise<VideoDetector> {
  const lm = await landmarkers(poseModel, "VIDEO");
  return {
    delegate: lm.delegate,
    detect(video, t, opts) {
      return toDetection(
        video.videoWidth,
        video.videoHeight,
        lm.pose.detectForVideo(video, t),
        opts.hands ? lm.hand.detectForVideo(video, t) : undefined,
        opts.face ? lm.face.detectForVideo(video, t) : undefined,
      );
    },
  };
}
