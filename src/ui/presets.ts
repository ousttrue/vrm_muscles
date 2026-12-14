// Built-in presets, written in the text notation so they double as examples.
export interface Preset {
  name: string;
  text: string;
}

export const PRESETS: readonly Preset[] = [
  { name: "T-Pose", text: "" },
  { name: "A-Pose", text: "both.UpperArm abduction=-40\n" },
  { name: "腕下ろし", text: "both.UpperArm abduction=-75\nboth.LowerArm flexion=10\n" },
  {
    name: "座り",
    text: [
      "both.UpperArm abduction=-75",
      "both.LowerArm flexion=20",
      "both.UpperLeg flexion=90",
      "both.LowerLeg flexion=90",
      "",
    ].join("\n"),
  },
  {
    name: "グー",
    text: [
      "both.UpperArm abduction=-75",
      "both.LowerArm flexion=90",
      "both.ThumbMetacarpal spread=20 curl=30",
      "both.ThumbProximal curl=40",
      "both.ThumbDistal curl=50",
      ...["Index", "Middle", "Ring", "Little"].flatMap((f) => [
        `both.${f}Proximal curl=85`,
        `both.${f}Intermediate curl=100`,
        `both.${f}Distal curl=70`,
      ]),
      "",
    ].join("\n"),
  },
];
