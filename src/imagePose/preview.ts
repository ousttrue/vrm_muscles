import { MIN_VISIBILITY, type Detection, type Pt2 } from "./fit";

/** BlazePose connections drawn in the preview (torso, arms, legs, feet). */
const POSE_LINES: ReadonlyArray<[number, number]> = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [15, 17], [15, 19], [17, 19], [16, 18], [16, 20], [18, 20],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
  [7, 0], [0, 8],
];
const HAND_LINES: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
// person's left = blue, right = pink (the box man's side colors)
const LEFT = "#6aa8d8", RIGHT = "#e08a9a", CENTER = "#7cc77c";
const sideColor = (a: number, b: number) => (a % 2 === 1 && b % 2 === 1 && a > 10 ? LEFT : a % 2 === 0 && b % 2 === 0 && a > 10 ? RIGHT : CENTER);

/** Draw the image with what was found in it, fit to the canvas' width. */
export function drawPreview(canvas: HTMLCanvasElement, image: HTMLImageElement, det: Detection, hands: Partial<Record<"left" | "right", number>>) {
  const w = canvas.clientWidth || 240;
  const k = w / det.image.width;
  canvas.width = Math.round(w * devicePixelRatio);
  canvas.height = Math.round(det.image.height * k * devicePixelRatio);
  canvas.style.height = `${det.image.height * k}px`;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(devicePixelRatio * k, 0, 0, devicePixelRatio * k, 0, 0);
  ctx.drawImage(image, 0, 0);
  const lw = 2 / k;
  const line = (a: Pt2, b: Pt2, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  };
  const dot = (p: Pt2, color: string, r = 2.5) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p[0], p[1], r / k, 0, Math.PI * 2);
    ctx.fill();
  };
  const face = det.face;
  if (face) for (const p of face.image.filter((_, i) => i % 4 === 0)) dot(p, "rgba(255,255,255,0.6)", 1);
  const pose = det.pose;
  if (pose) {
    const ok = (i: number) => (pose.visibility[i] ?? 0) >= MIN_VISIBILITY;
    for (const [a, b] of POSE_LINES) if (ok(a) && ok(b)) line(pose.image[a]!, pose.image[b]!, sideColor(a, b));
    pose.image.forEach((p, i) => ok(i) && dot(p, "#fff", 2));
  }
  det.hands.forEach((h, i) => {
    const color = hands.left === i ? LEFT : hands.right === i ? RIGHT : "#aaa";
    for (const [a, b] of HAND_LINES) line(h.image[a]!, h.image[b]!, color);
  });
}
