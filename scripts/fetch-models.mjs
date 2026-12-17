// Download the MediaPipe models into public/mediapipe/ and check their sha256 (docs/dependency-audit.md, audit 3).
// The models are not committed: run `npm run models` before `npm run dev` / `npm run build` (CI does it too).
// A file already present with the right hash is kept; a hash mismatch fails without writing the file.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const BASE = "https://storage.googleapis.com/mediapipe-models";
const MODELS = [
  {
    file: "pose_landmarker_heavy.task",
    url: `${BASE}/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task`,
    sha256: "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b",
  },
  {
    file: "pose_landmarker_full.task",
    url: `${BASE}/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`,
    sha256: "4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad",
  },
  {
    file: "hand_landmarker.task",
    url: `${BASE}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
    sha256: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  },
  {
    file: "face_landmarker.task",
    url: `${BASE}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
];

const dir = fileURLToPath(new URL("../public/mediapipe/", import.meta.url));
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

await mkdir(dir, { recursive: true });
let failed = false;
for (const m of MODELS) {
  const path = dir + m.file;
  const existing = await readFile(path).catch(() => undefined);
  if (existing && sha256(existing) === m.sha256) {
    console.log(`ok       ${m.file}`);
    continue;
  }
  const res = await fetch(m.url);
  if (!res.ok) {
    console.error(`FAILED   ${m.file}: HTTP ${res.status}`);
    failed = true;
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== m.sha256) {
    console.error(`MISMATCH ${m.file}: sha256 ${got}, expected ${m.sha256} (not written)`);
    failed = true;
    continue;
  }
  await writeFile(path, buf);
  console.log(`fetched  ${m.file} (${buf.length} bytes)`);
}
if (failed) process.exit(1);
