// Whole pose documents: reading either notation, the mirror image, and cutting out parts.
import { isInParts, type PosePart } from "../muscles/hierarchy";
import { quatMirrorX } from "../muscles/math";
import { mirrorMuscles } from "../muscles/mirror";
import { defaultProfile, lowerarmTwistProfile, thumb3dofProfile, type MuscleLimit, type Profile } from "../muscles/profile";
import { parsePoseJson } from "./json";
import type { FullPose, ParseResult, Pose, PoseContext } from "./pose";
import { parsePoseText } from "./text";

const PROFILES: readonly Profile[] = [defaultProfile, lowerarmTwistProfile, thumb3dofProfile];

/**
 * The muscle of `to` that does what `name` does in another of our profiles: the same one, or for the forearm twist
 * the one on the other bone (LowerArm / LowerArmTwist: same axis and same place in the chain, so the hand
 * ends up the same). undefined: `to` has none.
 */
function counterpart(name: string, to: Profile): string | undefined {
  const other = name.endsWith("LowerArmTwist.twist") ? name.replace("LowerArmTwist.", "LowerArm.") : name.replace(/LowerArm\.twist$/, "LowerArmTwist.twist");
  return [name, other].find((n) => to.muscleMap.has(n));
}

/**
 * Parse a document in the JSON or the text notation, whichever it is. A document of another known profile is
 * read by that profile and converted to the context's.
 */
export function parsePoseDocument(text: string, ctx: PoseContext): ParseResult {
  const body = text.replace(/^\uFEFF/, "");
  const isJson = body.trimStart().startsWith("{");
  const parse = isJson ? parsePoseJson : parsePoseText;
  const id = (isJson ? /"profile"\s*:\s*"([^"]*)"/ : /^[ \t]*@profile[ \t]+(\S+)/m).exec(body)?.[1];
  const from = PROFILES.find((p) => p.id === id);
  if (!from || from.id === ctx.profile.id) return parse(body, ctx);

  // the limits (and the disabled muscles) are the context's, so that clamping is reported with its line
  const limits = new Map<string, MuscleLimit>();
  for (const m of from.muscleMap.values()) {
    const to = counterpart(m.name, ctx.profile);
    const lim = to === undefined ? m : ctx.limits.get(to);
    if (lim) limits.set(m.name, lim);
  }
  const { pose, diagnostics } = parse(body, { profile: from, limits });
  pose.profile = ctx.profile.id;
  if (pose.muscles) {
    const muscles: Record<string, number> = {};
    for (const [name, v] of Object.entries(pose.muscles)) {
      const to = counterpart(name, ctx.profile);
      if (to !== undefined) muscles[to] = v;
      else if (v !== 0) diagnostics.push({ severity: "warning", message: `"${name}" (${from.id}) has no counterpart in ${ctx.profile.id}; ignored` });
    }
    pose.muscles = muscles;
  }
  return { pose, diagnostics };
}

const SWAP: Readonly<Record<string, string>> = { blinkLeft: "blinkRight", blinkRight: "blinkLeft" };

/** The mirror image of the pose: sides swapped, the root reflected through the YZ plane, the gaze turned over. */
export function mirrorPose(pose: FullPose, profile: Profile): FullPose {
  const out: FullPose = { ...pose, muscles: mirrorMuscles(pose.muscles, profile) };
  const { position: p, rotation: q } = pose.root ?? {};
  if (pose.root) out.root = { ...(p ? { position: [0 - p[0], p[1], p[2]] } : {}), ...(q ? { rotation: quatMirrorX(q) } : {}) };
  if (pose.lookAt) out.lookAt = { yaw: 0 - pose.lookAt.yaw, pitch: pose.lookAt.pitch };
  if (pose.expressions?.preset) {
    out.expressions = { ...pose.expressions, preset: Object.fromEntries(Object.entries(pose.expressions.preset).map(([k, v]) => [SWAP[k] ?? k, v])) };
  }
  return out;
}

/** The partial pose of the parts: only their muscles, no other section. */
export function cutParts(pose: FullPose, parts: PosePart[]): Pose {
  const muscles = Object.fromEntries(Object.entries(pose.muscles).filter(([n]) => isInParts(n.slice(0, n.lastIndexOf(".")), parts)));
  return { profile: pose.profile, parts, muscles };
}
