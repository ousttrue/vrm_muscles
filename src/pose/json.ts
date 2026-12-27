import type { Quat, Vec3 } from "../muscles/math";
import {
  assignMuscle,
  checkRotation,
  defaultContext,
  orderedNonZeroMuscles,
  POSE_FORMAT,
  POSE_SCHEMA_URL,
  POSE_VERSION,
  type Diagnostic,
  type ParseResult,
  type Pose,
  type PoseContext,
} from "./pose";
import { DEFAULT_PROFILE_ID } from "../muscles/profile";
import { assignBody, assignExpression, assignLookAt, checkParts, dropOutOfScope } from "./sections";

const TOP_KEYS = ["$schema", "format", "version", "profile", "parts", "body", "root", "muscles", "expressions", "lookAt"];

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
  // what a syntax error leaves: a 0.1 document with nothing in it
  let pose: Pose = { profile: ctx.profile.id, root: {}, muscles: {} };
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
  pose = { profile: ctx.profile.id };
  const error = (key: string, message: string) => diagnostics.push({ severity: "error", ...at(key), message });
  const uses02 =
    data.expressions !== undefined || data.lookAt !== undefined || data.body !== undefined || data.parts !== undefined;
  const is01 = !uses02 && (data.version === undefined || data.version === "0.1");
  if (data.format !== POSE_FORMAT) {
    diagnostics.push({ severity: "warning", ...at("format"), message: `"format" should be "${POSE_FORMAT}"` });
  }
  if (data.version === "0.1") {
    if (uses02) diagnostics.push({ severity: "warning", ...at("version"), message: `parts, expressions, lookAt and body need version "${POSE_VERSION}"; reading as ${POSE_VERSION}` });
  } else if (data.version !== undefined && data.version !== POSE_VERSION) {
    diagnostics.push({ severity: "warning", ...at("version"), message: `unsupported version "${String(data.version)}"; reading as ${POSE_VERSION}` });
  }
  if (data.profile !== undefined && data.profile !== ctx.profile.id) {
    diagnostics.push({ severity: "error", ...at("profile"), message: `unsupported profile "${String(data.profile)}"; reading as ${ctx.profile.id}` });
  }

  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.includes(key)) diagnostics.push({ severity: "warning", ...at(key), message: `unknown property "${key}"; ignored` });
  }

  if (data.parts !== undefined) {
    if (!Array.isArray(data.parts)) error("parts", `"parts" must be an array of part names`);
    pose.parts = Array.isArray(data.parts) ? checkParts(data.parts, diagnostics, lineOfKey(text, "parts")) : [];
  }
  if (data.root !== undefined) {
    if (!isRecord(data.root)) {
      diagnostics.push({ severity: "error", ...at("root"), message: `"root" must be an object` });
    } else {
      const root: NonNullable<Pose["root"]> = {};
      for (const key of Object.keys(data.root)) {
        if (key !== "position" && key !== "rotation") diagnostics.push({ severity: "warning", ...at(key), message: `unknown property "root.${key}"; ignored` });
      }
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

  if (data.muscles !== undefined) {
    pose.muscles = parseMusclesObject(data.muscles, ctx, diagnostics, text);
    dropOutOfScope(pose, diagnostics, (name) => lineOfKey(text, name));
  }

  if (data.expressions !== undefined) {
    if (!isRecord(data.expressions)) error("expressions", `"expressions" must be an object`);
    else {
      pose.expressions = {};
      for (const [kind, weights] of Object.entries(data.expressions)) {
        if (kind !== "preset" && kind !== "custom") error(kind, `unknown property "expressions.${kind}" (preset or custom)`);
        else if (!isRecord(weights)) error(kind, `"expressions.${kind}" must be an object`);
        else for (const [name, w] of Object.entries(weights)) assignExpression(pose.expressions, kind, name, w, diagnostics, lineOfKey(text, name));
      }
    }
  }
  if (data.lookAt !== undefined) {
    if (!isRecord(data.lookAt)) error("lookAt", `"lookAt" must be an object`);
    else {
      pose.lookAt = { yaw: 0, pitch: 0 };
      for (const [key, v] of Object.entries(data.lookAt)) assignLookAt(pose.lookAt, key, v, diagnostics, lineOfKey(text, key));
    }
  }
  if (data.body !== undefined) {
    if (!isRecord(data.body)) error("body", `"body" must be an object`);
    else {
      pose.body = {};
      for (const [key, v] of Object.entries(data.body)) assignBody(pose.body, key, v, diagnostics, lineOfKey(text, key));
    }
  }

  if (is01) {
    pose.root ??= {};
    pose.muscles ??= {};
  }
  return { pose, diagnostics };
}

/** Serialize to pose JSON (0.2). Zero muscles are omitted, order is the profile order. Sections the pose lacks are left out. */
export function serializePoseJson(pose: Pose, ctx: PoseContext = defaultContext()): string {
  const out: Record<string, unknown> = {
    // the schema lists the muscles of the default profile only
    ...(ctx.profile.id === DEFAULT_PROFILE_ID ? { $schema: POSE_SCHEMA_URL } : {}),
    format: POSE_FORMAT,
    version: POSE_VERSION,
    profile: ctx.profile.id,
  };
  if (pose.parts) out.parts = pose.parts;
  if (pose.body) out.body = pose.body;
  if (pose.root) {
    const r: Record<string, unknown> = {};
    if (pose.root.position) r.position = [...pose.root.position];
    if (pose.root.rotation) r.rotation = [...pose.root.rotation];
    out.root = r;
  }
  if (pose.muscles) out.muscles = Object.fromEntries(orderedNonZeroMuscles(ctx.profile, pose.muscles));
  if (pose.expressions) out.expressions = pose.expressions;
  if (pose.lookAt) out.lookAt = pose.lookAt;
  // Keep short arrays on one line for readability.
  return JSON.stringify(out, null, 2).replace(/\[\s+([^\[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s*/).join(", ")}]`);
}
