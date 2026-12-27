// Built-in presets, written in the text notation so they double as examples.
export interface Preset {
  name: string;
  text: string;
  /** A partial pose (its text has @parts): shown apart from the full-body ones. */
  partial?: true;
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
  { name: "T-Pose", text: "" },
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
