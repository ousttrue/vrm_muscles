import type { Quat, Vec3 } from "../muscles/math";
import {
  assignMuscle,
  checkRotation,
  defaultContext,
  orderedNonZeroMuscles,
  POSE_FORMAT,
  POSE_VERSION,
  type Diagnostic,
  type ParseResult,
  type Pose,
  type PoseContext,
} from "./pose";

function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Best-effort line of a JSON key, for diagnostics. */
function lineOfKey(text: string | undefined, key: string): number | undefined {
  if (text === undefined) return undefined;
  const i = text.indexOf(JSON.stringify(key));
  return i < 0 ? undefined : lineOfOffset(text, i);
}

function numberArray(v: unknown, len: number): number[] | undefined {
  if (!Array.isArray(v) || v.length !== len) return undefined;
  if (!v.every((x) => typeof x === "number" && Number.isFinite(x))) return undefined;
  return v as number[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Parse the `muscles` object (also used for glTF `poses[].muscles`).
 * Unknown names / bad values are reported and skipped; out-of-range values are clamped.
 */
export function parseMusclesObject(
  obj: unknown,
  ctx: PoseContext = defaultContext(),
  diag: Diagnostic[] = [],
  sourceText?: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(obj)) {
    diag.push({ severity: "error", message: `"muscles" must be an object` });
    return out;
  }
  for (const [name, v] of Object.entries(obj)) {
    const line = lineOfKey(sourceText, name);
    if (typeof v !== "number") {
      diag.push({ severity: "error", ...(line === undefined ? {} : { line }), message: `"${name}": value must be a number` });
      continue;
    }
    assignMuscle(ctx, out, name, v, diag, line);
  }
  return out;
}

/** Parse pose JSON text. Never throws; problems go to diagnostics. */
export function parsePoseJson(text: string, ctx: PoseContext = defaultContext()): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const pose: Pose = { profile: ctx.profile.id, muscles: {} };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const m = /position (\d+)/.exec(msg);
    const lm = /line (\d+)/.exec(msg);
    const line = lm ? Number(lm[1]) : m ? lineOfOffset(text, Number(m[1])) : undefined;
    diagnostics.push({ severity: "error", ...(line === undefined ? {} : { line }), message: `JSON syntax error: ${msg}` });
    return { pose, diagnostics };
  }
  if (!isRecord(data)) {
    diagnostics.push({ severity: "error", line: 1, message: "pose JSON must be an object" });
    return { pose, diagnostics };
  }
  const at = (key: string) => {
    const line = lineOfKey(text, key);
    return line === undefined ? {} : { line };
  };
  if (data.format !== POSE_FORMAT) {
    diagnostics.push({ severity: "warning", ...at("format"), message: `"format" should be "${POSE_FORMAT}"` });
  }
  if (data.version !== undefined && data.version !== POSE_VERSION) {
    diagnostics.push({ severity: "warning", ...at("version"), message: `unsupported version "${String(data.version)}"; reading as ${POSE_VERSION}` });
  }
  if (data.profile !== undefined && data.profile !== ctx.profile.id) {
    diagnostics.push({ severity: "error", ...at("profile"), message: `unsupported profile "${String(data.profile)}"; reading as ${ctx.profile.id}` });
  }

  if (data.root !== undefined) {
    if (!isRecord(data.root)) {
      diagnostics.push({ severity: "error", ...at("root"), message: `"root" must be an object` });
    } else {
      const root: NonNullable<Pose["root"]> = {};
      if (data.root.position !== undefined) {
        const p = numberArray(data.root.position, 3);
        if (p) root.position = p as unknown as Vec3;
        else diagnostics.push({ severity: "error", ...at("position"), message: `"root.position" must be [x, y, z]` });
      }
      if (data.root.rotation !== undefined) {
        const r = numberArray(data.root.rotation, 4);
        const line = lineOfKey(text, "rotation");
        if (!r) diagnostics.push({ severity: "error", ...at("rotation"), message: `"root.rotation" must be [x, y, z, w]` });
        else {
          const q = checkRotation(r as unknown as Quat, diagnostics, line);
          if (q) root.rotation = q;
        }
      }
      pose.root = root;
    }
  }

  if (data.muscles !== undefined) pose.muscles = parseMusclesObject(data.muscles, ctx, diagnostics, text);
  return { pose, diagnostics };
}

/** Serialize to pose JSON. Zero muscles are omitted, order is the profile order. */
export function serializePoseJson(pose: Pose, ctx: PoseContext = defaultContext()): string {
  const out: Record<string, unknown> = { format: POSE_FORMAT, version: POSE_VERSION, profile: ctx.profile.id };
  if (pose.root && (pose.root.position || pose.root.rotation)) {
    const r: Record<string, unknown> = {};
    if (pose.root.position) r.position = [...pose.root.position];
    if (pose.root.rotation) r.rotation = [...pose.root.rotation];
    out.root = r;
  }
  out.muscles = Object.fromEntries(orderedNonZeroMuscles(ctx.profile, pose.muscles));
  // Keep short arrays on one line for readability.
  return JSON.stringify(out, null, 2).replace(/\[\s+([^\[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s*/).join(", ")}]`);
}
