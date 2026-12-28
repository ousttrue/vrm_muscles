// Built-in presets, written in the text notation so they double as examples.
import { mergePose, parsePoseText, type Diagnostic, type FullPose, type PoseContext } from "../pose";

export interface Preset {
  name: string;
  text: string;
  /** A partial pose (its text has @parts): shown apart from the full-body ones. */
  partial?: true;
  /** The root goes back to the rest position too. The other presets keep the current root. */
  resetRoot?: true;
}

/** The pose after pressing the preset's button. */
export function applyPreset(current: FullPose, preset: Preset, ctx?: PoseContext): { pose: FullPose; diagnostics: Diagnostic[] } {
  const { pose, diagnostics } = parsePoseText(preset.text, ctx);
  // a text without a root line may still mean the default root (0.1): what counts is `resetRoot`
  const { root: _, ...rest } = pose;
  return { pose: mergePose(current, preset.resetRoot ? { ...rest, root: {} } : rest), diagnostics };
}

const SIT_LEGS = ["both.UpperLeg flexion=90", "both.LowerLeg flexion=90"];
const FIST = [
  "both.ThumbMetacarpal spread=20 curl=30",
  "both.ThumbProximal curl=40",
  "both.ThumbDistal curl=50",
  ...["Index", "Middle", "Ring", "Little"].flatMap((f) => [
    `both.${f}Proximal curl=85`,
    `both.${f}Intermediate curl=100`,
    `both.${f}Distal curl=70`,
  ]),
];

export const PRESETS: readonly Preset[] = [
  { name: "T-Pose", text: "", resetRoot: true },
  { name: "A-Pose", text: "both.UpperArm abduction=-40\n" },
  { name: "腕下ろし", text: "both.UpperArm abduction=-75\nboth.LowerArm flexion=10\n" },
  {
    name: "座り",
    text: [
      "both.UpperArm abduction=-75",
      "both.LowerArm flexion=20",
      ...SIT_LEGS,
      "",
    ].join("\n"),
  },
  {
    name: "グー",
    text: [
      "both.UpperArm abduction=-75",
      "both.LowerArm flexion=90",
      ...FIST,
      "",
    ].join("\n"),
  },
  // Partial poses: they overwrite only their parts of the current pose ("muscles" alone: all of the part is 0°).
  { name: "座り（脚だけ）", partial: true, text: ["@parts legs", ...SIT_LEGS, ""].join("\n") },
  { name: "脚を戻す", partial: true, text: "@parts legs\nmuscles\n" },
  { name: "グー（両手だけ）", partial: true, text: ["@parts leftHand rightHand", ...FIST, ""].join("\n") },
  { name: "パー（両手だけ）", partial: true, text: "@parts leftHand rightHand\nmuscles\n" },
];
