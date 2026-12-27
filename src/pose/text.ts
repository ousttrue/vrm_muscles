import type { Quat, Vec3 } from "../muscles/math";
import {
  assignMuscle,
  checkRotation,
  defaultContext,
  orderedNonZeroMuscles,
  type Diagnostic,
  type ParseResult,
  type Pose,
  type PoseContext,
} from "./pose";
import { assignBody, assignExpression, assignLookAt, BODY_KEYS, checkParts, dropOutOfScope } from "./sections";

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const BOTH_PREFIX = "both.";
const CUSTOM_PREFIX = "custom.";

function parseNumber(s: string): number | undefined {
  return NUMBER_RE.test(s) ? Number(s) : undefined;
}

function parseNumberList(s: string, len: number): number[] | undefined {
  const parts = s.split(",");
  if (parts.length !== len) return undefined;
  const nums = parts.map((p) => parseNumber(p.trim()));
  return nums.every((n) => n !== undefined) ? (nums as number[]) : undefined;
}

/** Custom expression names are free text: whitespace, "=", "#" and "%" are percent-encoded. */
const encodeName = (s: string) => s.replace(/[\s=#%]/gu, encodeURIComponent);
function decodeName(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}

/**
 * Parse the lightweight text notation. Never throws.
 * Errors are reported with line numbers; valid lines (and valid tokens) are still read.
 *
 * The text has no version. With a 0.2 line in it (@parts, root or muscles alone, expression, lookAt, body) the root and the
 * muscles are left as they are when they have no line; without one, they are the default (0.1).
 */
export function parsePoseText(text: string, ctx: PoseContext = defaultContext()): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const pose: Pose = { profile: ctx.profile.id };
  const muscles: Record<string, number> = {};
  const muscleLines = new Map<string, number>();
  let hasMuscles = false;
  let is02 = false;
  const err = (line: number, message: string) => diagnostics.push({ severity: "error", line, message });

  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = idx + 1;
    const hash = raw.indexOf("#");
    const body = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!body) return;
    const [head, ...tokens] = body.split(/\s+/) as [string, ...string[]];

    if (head === "@profile") {
      if (tokens.length !== 1) err(line, "@profile takes exactly one profile id");
      else if (tokens[0] !== ctx.profile.id) err(line, `unsupported profile "${tokens[0]}"; reading as ${ctx.profile.id}`);
      return;
    }
    if (head === "@parts") {
      is02 = true;
      pose.parts = checkParts([...(pose.parts ?? []), ...tokens], diagnostics, line);
      return;
    }
    if (head.startsWith("@")) {
      err(line, `unknown directive "${head}"`);
      return;
    }

    if (head === "root") {
      const root: NonNullable<Pose["root"]> = { ...pose.root };
      if (tokens.length === 0) is02 = true; // "root" alone: the default root
      for (const tok of tokens) {
        const eq = tok.indexOf("=");
        const key = eq < 0 ? tok : tok.slice(0, eq);
        const val = eq < 0 ? "" : tok.slice(eq + 1);
        if (key === "pos") {
          const p = parseNumberList(val, 3);
          if (p) root.position = p as unknown as Vec3;
          else err(line, `root pos must be x,y,z (got "${tok}")`);
        } else if (key === "rot") {
          const r = parseNumberList(val, 4);
          if (!r) err(line, `root rot must be x,y,z,w (got "${tok}")`);
          else {
            const q = checkRotation(r as unknown as Quat, diagnostics, line);
            if (q) root.rotation = q;
          }
        } else {
          err(line, `unknown root parameter "${tok}"`);
        }
      }
      pose.root = root;
      return;
    }

    if (head === "muscles") {
      is02 = hasMuscles = true;
      if (tokens.length > 0) err(line, "muscles takes no parameters (it says that the muscles without a line are 0°)");
      return;
    }

    if (head === "expression" || head === "lookAt" || head === "body") {
      is02 = true;
      // "expression" alone: all the expressions are 0
      if (head === "expression") pose.expressions ??= {};
      else if (tokens.length === 0) err(line, `${head} needs key=value`);
      for (const tok of tokens) {
        const eq = tok.indexOf("=");
        const key = tok.slice(0, Math.max(eq, 0));
        const value = parseNumber(tok.slice(eq + 1));
        if (!key || value === undefined) {
          err(line, `expected key=number, got "${tok}"`);
        } else if (head === "lookAt") {
          assignLookAt((pose.lookAt ??= { yaw: 0, pitch: 0 }), key, value, diagnostics, line);
        } else if (head === "body") {
          assignBody((pose.body ??= {}), key, value, diagnostics, line);
        } else if (key.startsWith(CUSTOM_PREFIX)) {
          const name = decodeName(key.slice(CUSTOM_PREFIX.length));
          if (!name) err(line, `bad custom expression name in "${tok}"`);
          else assignExpression(pose.expressions!, "custom", name, value, diagnostics, line);
        } else {
          assignExpression(pose.expressions!, "preset", key, value, diagnostics, line);
        }
      }
      return;
    }

    // Bone line: <bone> <muscle>=<deg> ...
    let bones: string[];
    if (head.startsWith(BOTH_PREFIX)) {
      const suffix = head.slice(BOTH_PREFIX.length);
      bones = [`left${suffix}`, `right${suffix}`];
    } else {
      bones = [head];
    }
    if (!bones.every((b) => ctx.profile.boneMap.has(b))) {
      err(line, `unknown bone "${head}"`);
      return;
    }
    hasMuscles = true;
    if (tokens.length === 0) {
      err(line, `"${head}" has no muscle=value`);
      return;
    }
    for (const tok of tokens) {
      const eq = tok.indexOf("=");
      if (eq <= 0) {
        err(line, `expected muscle=value, got "${tok}"`);
        continue;
      }
      const movement = tok.slice(0, eq);
      const value = parseNumber(tok.slice(eq + 1));
      if (value === undefined) {
        err(line, `"${tok}": value must be a decimal number in degrees`);
        continue;
      }
      if (!ctx.profile.boneMap.get(bones[0]!)!.muscles.some((m) => m.movement === movement)) {
        err(line, `unknown muscle "${movement}" for bone "${head}"`);
        continue;
      }
      for (const b of bones) {
        const name = `${b}.${movement}`;
        muscleLines.set(name, line);
        assignMuscle(ctx, muscles, name, value, diagnostics, line);
      }
    }
  });

  if (hasMuscles || !is02) pose.muscles = muscles;
  if (!is02) pose.root ??= {};
  dropOutOfScope(pose, diagnostics, (name) => muscleLines.get(name));
  return { pose, diagnostics };
}

function fmt(v: number): string {
  return Object.is(v, -0) ? "0" : String(v);
}

/**
 * Serialize to the text notation: one line per bone, bones in profile order,
 * muscles in gimbal order, zero values omitted. A pose with only a root and muscles is written without 0.2 lines,
 * so its missing root reads back as the default root.
 */
export function serializePoseText(pose: Pose, ctx: PoseContext = defaultContext()): string {
  const lines = [`@profile ${ctx.profile.id}`];
  if (pose.parts) lines.push(`@parts ${pose.parts.join(" ")}`);
  if (pose.body) {
    const parts = BODY_KEYS.flatMap((k) => (pose.body![k] === undefined ? [] : [`${k}=${fmt(pose.body![k]!)}`]));
    if (parts.length) lines.push(`body ${parts.join(" ")}`);
  }
  const root = pose.root;
  const other02 = !!(pose.expressions || pose.lookAt || lines.length > 1);
  // "root" alone is written when it matters: for the default root in a 0.2 text, and to make a text without
  // muscles a 0.2 one (in 0.1 that would be the T-Pose)
  if (other02 ? root && !root.position && !root.rotation : !pose.muscles) lines.push("root");
  if (root?.position || root?.rotation) {
    const parts = ["root"];
    if (root?.position) parts.push(`pos=${root.position.map(fmt).join(",")}`);
    if (root?.rotation) parts.push(`rot=${root.rotation.map(fmt).join(",")}`);
    lines.push(parts.join(" "));
  }
  const muscles = pose.muscles ? orderedNonZeroMuscles(ctx.profile, pose.muscles) : [];
  if (pose.muscles && muscles.length === 0 && other02) lines.push("muscles");
  let currentBone = "";
  let current: string[] = [];
  const flush = () => {
    if (current.length) lines.push(`${currentBone} ${current.join(" ")}`);
  };
  for (const [name, v] of muscles) {
    const m = ctx.profile.muscleMap.get(name)!;
    if (m.bone !== currentBone) {
      flush();
      currentBone = m.bone;
      current = [];
    }
    current.push(`${m.movement}=${fmt(v)}`);
  }
  flush();
  if (pose.expressions) {
    const { preset = {}, custom = {} } = pose.expressions;
    lines.push(["expression", ...Object.entries(preset).map(([n, w]) => `${n}=${fmt(w)}`), ...Object.entries(custom).map(([n, w]) => `${CUSTOM_PREFIX}${encodeName(n)}=${fmt(w)}`)].join(" "));
  }
  if (pose.lookAt) lines.push(`lookAt yaw=${fmt(pose.lookAt.yaw)} pitch=${fmt(pose.lookAt.pitch)}`);
  return lines.join("\n") + "\n";
}
