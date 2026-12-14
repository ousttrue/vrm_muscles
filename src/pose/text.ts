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

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const BOTH_PREFIX = "both.";

function parseNumber(s: string): number | undefined {
  return NUMBER_RE.test(s) ? Number(s) : undefined;
}

function parseNumberList(s: string, len: number): number[] | undefined {
  const parts = s.split(",");
  if (parts.length !== len) return undefined;
  const nums = parts.map((p) => parseNumber(p.trim()));
  return nums.every((n) => n !== undefined) ? (nums as number[]) : undefined;
}

/**
 * Parse the lightweight text notation. Never throws.
 * Errors are reported with line numbers; valid lines (and valid tokens) are still read.
 */
export function parsePoseText(text: string, ctx: PoseContext = defaultContext()): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const pose: Pose = { profile: ctx.profile.id, muscles: {} };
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
    if (head.startsWith("@")) {
      err(line, `unknown directive "${head}"`);
      return;
    }

    if (head === "root") {
      const root: NonNullable<Pose["root"]> = { ...pose.root };
      if (tokens.length === 0) err(line, "root needs pos=x,y,z and/or rot=x,y,z,w");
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
      for (const b of bones) assignMuscle(ctx, pose.muscles, `${b}.${movement}`, value, diagnostics, line);
    }
  });

  return { pose, diagnostics };
}

function fmt(v: number): string {
  return Object.is(v, -0) ? "0" : String(v);
}

/**
 * Serialize to the text notation: one line per bone, bones in profile order,
 * muscles in gimbal order, zero values omitted.
 */
export function serializePoseText(pose: Pose, ctx: PoseContext = defaultContext()): string {
  const lines = [`@profile ${ctx.profile.id}`];
  const root = pose.root;
  if (root && (root.position || root.rotation)) {
    const parts = ["root"];
    if (root.position) parts.push(`pos=${root.position.map(fmt).join(",")}`);
    if (root.rotation) parts.push(`rot=${root.rotation.map(fmt).join(",")}`);
    lines.push(parts.join(" "));
  }
  let currentBone = "";
  let current: string[] = [];
  const flush = () => {
    if (current.length) lines.push(`${currentBone} ${current.join(" ")}`);
  };
  for (const [name, v] of orderedNonZeroMuscles(ctx.profile, pose.muscles)) {
    const m = ctx.profile.muscleMap.get(name)!;
    if (m.bone !== currentBone) {
      flush();
      currentBone = m.bone;
      current = [];
    }
    current.push(`${m.movement}=${fmt(v)}`);
  }
  flush();
  return lines.join("\n") + "\n";
}
