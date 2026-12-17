/**
 * Japanese display names for bones and muscles (UI only).
 *
 * The canonical vocabulary is still the English one (profile JSON, pose text, gizmo labels); these
 * names are shown next to it. A muscle's Japanese term names the movement of its positive value,
 * and `positive` is the "正の向き" column of the profile table in tpose_muscle/SYNKAI_tpose_muscles.md.
 * Muscles are named for the left side; the right side is the mirror image, so the same words apply
 * (except the midline lateral / rotation, whose positive is "to the model's left": their terms say
 * so, 左側屈 / 左回旋, since 側屈 / 回旋 alone name no direction).
 */

export interface MuscleJa {
  /** Short term for the movement of the positive value, e.g. "外転". */
  readonly term: string;
  /** What the positive value does, from the spec table. */
  readonly positive: string;
}

const SIDE_JA = { left: "左", right: "右" } as const;

/**
 * Bone names without the left / right prefix: the bone ("骨名") and its common name ("通称"),
 * shown as "骨名（通称）". For limbs the common name is the joint the bone's muscles turn
 * (LowerArm -> 肘). `en` is a plain English word for bones whose VRM name is not obvious.
 */
const BONE_NAMES: Readonly<Record<string, { ja: string; common: string; en?: string }>> = {
  hips: { ja: "骨盤", common: "root", en: "pelvis" },
  spine: { ja: "腰椎", common: "腰", en: "waist" },
  chest: { ja: "胸椎", common: "胸" },
  upperChest: { ja: "上部胸椎", common: "胸の上部" },
  neck: { ja: "頸椎", common: "首" },
  head: { ja: "頭蓋骨", common: "頭" },
  jaw: { ja: "下顎骨", common: "あご" },
  Eye: { ja: "眼球", common: "目" },
  Shoulder: { ja: "鎖骨", common: "肩の付け根", en: "collarbone" },
  UpperArm: { ja: "上腕骨", common: "肩", en: "shoulder" },
  LowerArm: { ja: "前腕骨", common: "肘", en: "elbow" },
  LowerArmTwist: { ja: "橈骨", common: "前腕のひねり", en: "forearm twist" },
  Hand: { ja: "手根骨", common: "手首", en: "wrist" },
  UpperLeg: { ja: "大腿骨", common: "脚の付け根", en: "hip joint" },
  LowerLeg: { ja: "下腿骨", common: "膝", en: "knee" },
  Foot: { ja: "足根骨", common: "足首", en: "ankle" },
  Toes: { ja: "趾骨", common: "つま先" },
};

const FINGER_JA: Readonly<Record<string, string>> = {
  Thumb: "親指",
  Index: "人差し指",
  Middle: "中指",
  Ring: "薬指",
  Little: "小指",
};

/** Finger segments: the bone and the joint it turns at (common name). */
const SEGMENT_NAMES: Readonly<Record<string, { ja: string; common: string; en?: string }>> = {
  Metacarpal: { ja: "中手骨", common: "付け根" }, // thumb only (CM joint)
  Proximal: { ja: "基節骨", common: "付け根", en: "knuckle" }, // MP joint
  Intermediate: { ja: "中節骨", common: "第二関節" }, // PIP joint
  Distal: { ja: "末節骨", common: "第一関節" }, // DIP joint (thumb: IP joint)
};
/** The thumb has no intermediate: its proximal turns at the 第二関節 (MP). */
const THUMB_PROXIMAL = { ja: "基節骨", common: "第二関節" };

/**
 * LowerArm in a profile with a LowerArmTwist bone (lowerarm_twist.html): the twist goes to the
 * radius (橈骨, LowerArmTwist), and LowerArm keeps only the elbow flexion of the ulna (尺骨).
 */
const LOWER_ARM_WITH_TWIST = { ja: "尺骨", common: "肘", en: "elbow" };

/** Options for the bone names. */
export interface BoneNameOptions {
  /** false drops 左 / 右 (when the side is shown elsewhere). Default true. */
  withSide?: boolean;
  /** false drops the common name (where space is short: "前腕骨"). Default true. */
  withCommon?: boolean;
  /** The profile in use; some names depend on it (LowerArm with a LowerArmTwist bone). */
  profile?: { readonly boneMap: ReadonlyMap<string, unknown> };
}

function splitSide(bone: string): { side?: "left" | "right"; base: string } {
  const m = /^(left|right)(.+)$/.exec(bone);
  return m ? { side: m[1] as "left" | "right", base: m[2]! } : { base: bone };
}

function baseBoneNames(base: string, opt: BoneNameOptions = {}): { ja: string; short: string; en: string | undefined } | undefined {
  const fmt = (n: { ja: string; common: string; en?: string }, prefix = "") => ({
    ja: `${prefix}${n.ja}（${n.common}）`,
    short: `${prefix}${n.ja}`,
    en: n.en,
  });
  if (base === "LowerArm" && opt.profile?.boneMap.has("leftLowerArmTwist")) return fmt(LOWER_ARM_WITH_TWIST);
  const direct = BONE_NAMES[base];
  if (direct) return fmt(direct);
  const f = /^(Thumb|Index|Middle|Ring|Little)(Metacarpal|Proximal|Intermediate|Distal)$/.exec(base);
  if (!f) return undefined;
  const seg = f[1] === "Thumb" && f[2] === "Proximal" ? THUMB_PROXIMAL : SEGMENT_NAMES[f[2]!]!;
  return fmt(seg, `${FINGER_JA[f[1]!]} `);
}

/**
 * Japanese name of a VRM humanoid bone as "骨名（通称）", e.g. "leftLowerArm" -> "左前腕骨（肘）".
 * undefined for unknown bones.
 */
export function boneJa(bone: string, opt: BoneNameOptions = {}): string | undefined {
  const { side, base } = splitSide(bone);
  const names = baseBoneNames(base, opt);
  const ja = opt.withCommon === false ? names?.short : names?.ja;
  if (!ja) return undefined;
  return side && opt.withSide !== false ? `${SIDE_JA[side]}${ja}` : ja;
}

/** Plain English word for a bone whose VRM name is not obvious ("leftLowerLeg" -> "knee"), else undefined. */
export function boneEn(bone: string): string | undefined {
  return baseBoneNames(splitSide(bone).base)?.en;
}

const TRUNK: Readonly<Record<string, MuscleJa>> = {
  flexion: { term: "前屈", positive: "前屈" },
  lateral: { term: "左側屈", positive: "左へ側屈" },
  rotation: { term: "左回旋", positive: "左を向く" },
};
const NECK: Readonly<Record<string, MuscleJa>> = {
  flexion: { term: "前屈", positive: "うつむく" },
  lateral: { term: "左側屈", positive: "左へ傾ける" },
  rotation: { term: "左回旋", positive: "左を向く" },
};
const FOREARM_TWIST: MuscleJa = { term: "回内", positive: "回内（親指が下へ）" };
const FINGER_CURL: MuscleJa = { term: "屈曲", positive: "掌側へ曲げる" };

/** Key: bone name without the side prefix. */
const MUSCLE_JA: Readonly<Record<string, Readonly<Record<string, MuscleJa>>>> = {
  spine: TRUNK,
  chest: TRUNK,
  upperChest: TRUNK,
  neck: NECK,
  head: NECK,
  Shoulder: {
    elevation: { term: "挙上", positive: "肩をすくめる" },
    protraction: { term: "前方突出", positive: "肩を前へ出す" },
  },
  UpperArm: {
    abduction: { term: "外転", positive: "腕を上げる（T-Pose から）" },
    flexion: { term: "屈曲", positive: "腕を前へ振る" },
    twist: { term: "内旋", positive: "内旋" },
  },
  LowerArm: {
    flexion: { term: "屈曲", positive: "肘を曲げる" },
    twist: FOREARM_TWIST,
  },
  LowerArmTwist: { twist: FOREARM_TWIST },
  Hand: {
    flexion: { term: "掌屈", positive: "掌側へ曲げる" },
    deviation: { term: "橈屈", positive: "親指側へ倒す" },
  },
  ThumbMetacarpal: {
    spread: { term: "外転", positive: "人差し指から離れる" },
    curl: FINGER_CURL,
    // only in the thumb3dof experiment (tpose_muscle/thumb.md)
    twist: { term: "回内（対立）", positive: "指腹が他の指へ向く" },
  },
  IndexProximal: { spread: { term: "外転", positive: "中指から離れる" }, curl: FINGER_CURL },
  MiddleProximal: { spread: { term: "外転", positive: "親指側へ" }, curl: FINGER_CURL },
  RingProximal: { spread: { term: "外転", positive: "中指から離れる" }, curl: FINGER_CURL },
  LittleProximal: { spread: { term: "外転", positive: "中指から離れる" }, curl: FINGER_CURL },
  UpperLeg: {
    flexion: { term: "屈曲", positive: "脚を前へ上げる" },
    abduction: { term: "外転", positive: "脚を外へ開く" },
    twist: { term: "内旋", positive: "内旋（つま先が内へ）" },
  },
  LowerLeg: {
    flexion: { term: "屈曲", positive: "膝を曲げる" },
    twist: { term: "内旋", positive: "内旋" },
  },
  Foot: {
    dorsiflexion: { term: "背屈", positive: "つま先を上げる" },
    inversion: { term: "内反", positive: "足裏を内側へ向ける" },
  },
  Toes: { flexion: { term: "屈曲", positive: "指を曲げる" } },
};

/** "leftLowerLeg" -> "leftLowerLeg (knee) 左下腿骨（膝）": the VRM name with the plain English and Japanese names. */
export function boneLabel(bone: string, profile?: BoneNameOptions["profile"]): string {
  const en = boneEn(bone);
  const ja = boneJa(bone, profile ? { profile } : {});
  return [bone + (en ? ` (${en})` : ""), ja].filter(Boolean).join(" ");
}

/** Japanese term and positive direction of a muscle, e.g. "rightUpperArm.abduction" -> 外転. */
export function muscleJa(muscle: string): MuscleJa | undefined {
  const dot = muscle.lastIndexOf(".");
  if (dot < 0) return undefined;
  const { base } = splitSide(muscle.slice(0, dot));
  const movement = muscle.slice(dot + 1);
  const table = MUSCLE_JA[base] ?? (/(Intermediate|Distal)$|^Thumb(Proximal|Distal)$/.test(base) ? { curl: FINGER_CURL } : undefined);
  return table?.[movement];
}
