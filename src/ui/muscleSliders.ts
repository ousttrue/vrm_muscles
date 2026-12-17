import type { BoneDef, MuscleLimit, Profile } from "../muscles/profile";
import { clampDeg, degToNormalized, normalizedToDeg } from "../muscles/range";
import type { MuscleValues } from "../muscles/compose";
import { boneJa, boneLabel, muscleJa } from "./ja";

interface Row {
  name: string;
  limit: MuscleLimit | undefined; // undefined = disabled
  slider: HTMLInputElement;
  number: HTMLInputElement;
  el: HTMLElement;
}

type Region = "trunk" | "arm" | "fingers" | "leg";

const REGION_LABEL: Record<Region, string> = { trunk: "体幹", arm: "腕", fingers: "指", leg: "脚" };
const SIDE_LABEL = { left: "左", right: "右" } as const;

function jaSpan(text: string): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = "ja";
  s.textContent = text;
  return s;
}

/** Body region of a bone, by its name. */
export function boneRegion(bone: string): Region {
  const base = bone.replace(/^(left|right)/, "");
  if (base === bone) return "trunk";
  if (/^(Thumb|Index|Middle|Ring|Little)/.test(base)) return "fingers";
  if (/^(UpperLeg|LowerLeg|Foot|Toes)$/.test(base)) return "leg";
  return "arm"; // Shoulder, UpperArm, LowerArm, Hand
}

/**
 * Per-muscle editors: a slider for the normalized value (-1..1) and a number field for degrees
 * (the canonical value). Collapsible groups: trunk, then left / right side by side for arms,
 * fingers and legs.
 */
export class MuscleSliders {
  private rows = new Map<string, Row>();
  /** bone -> its group and its heading */
  private boneUi = new Map<string, { group: HTMLDetailsElement; heading: HTMLElement }>();

  constructor(
    private readonly container: HTMLElement,
    private readonly onChange: (muscle: string, deg: number) => void,
    /** Called when the user starts operating a bone's slider / degrees field. */
    private readonly onSelectBone?: (bone: string) => void,
  ) {}

  build(profile: Profile, limits: ReadonlyMap<string, MuscleLimit>, presentBones: (bone: string) => boolean): void {
    this.container.replaceChildren();
    this.rows.clear();
    this.boneUi.clear();

    const group = (label: string, bones: readonly BoneDef[], side?: "left" | "right"): HTMLDetailsElement => {
      const det = document.createElement("details");
      det.className = "muscle-group" + (side ? ` paired side-${side}` : "");
      const sum = document.createElement("summary");
      sum.textContent = label;
      det.appendChild(sum);
      for (const b of bones) this.addBone(det, b, profile, limits, presentBones(b.bone));
      return det;
    };
    const by = (region: Region, side?: "left" | "right") =>
      profile.bones.filter((b) => boneRegion(b.bone) === region && (side === undefined || b.side === side));

    // trunk top to bottom, as on screen (descending Y): head, neck, upperChest, chest, spine.
    // The profile lists the spine chain upward, so this is its reverse for any humanoid.
    const trunk = group(REGION_LABEL.trunk, by("trunk").reverse());
    trunk.classList.add("side-center");
    this.container.appendChild(trunk);
    for (const region of ["arm", "fingers", "leg"] as const) {
      const pair = document.createElement("div");
      pair.className = "group-pair";
      for (const side of ["left", "right"] as const) {
        pair.appendChild(group(`${SIDE_LABEL[side]}${REGION_LABEL[region]}`, by(region, side), side));
      }
      this.container.appendChild(pair);
    }
  }

  private addBone(det: HTMLDetailsElement, b: BoneDef, profile: Profile, limits: ReadonlyMap<string, MuscleLimit>, present: boolean) {
    const heading = document.createElement("div");
    heading.className = "bone-heading";
    // the side is already in the group name
    heading.textContent = b.side === "center" ? b.bone : b.bone.replace(/^(left|right)/, "");
    const bja = boneJa(b.bone, { withSide: false, withCommon: false, profile }); // the English alias and common name only in the hover popup (title)
    if (bja) heading.append(" ", jaSpan(bja));
    heading.title = boneLabel(b.bone, profile);
    if (!present) {
      heading.append("（モデルにない）");
      heading.classList.add("absent");
    }
    det.appendChild(heading);
    this.boneUi.set(b.bone, { group: det, heading });

    for (const m of b.muscles) {
      const limit = limits.get(m.name);
      const row = document.createElement("div");
      row.className = "muscle-row";
      const label = document.createElement("span");
      label.className = "muscle-name";
      label.textContent = m.movement;
      const mja = muscleJa(m.name);
      if (mja) label.append(" ", jaSpan(mja.term));
      label.title =
        (limit ? `${m.name} [${limit.minDeg}, ${limit.maxDeg}]°` : `${m.name}（無効）`) +
        (mja ? `\n${mja.term}（正: ${mja.positive}）` : "");
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = "-1";
      slider.max = "1";
      slider.step = "0.001";
      slider.className = "muscle-slider";
      const number = document.createElement("input");
      number.type = "number";
      number.step = "0.1";
      number.className = "muscle-deg";
      if (limit) {
        number.min = String(limit.minDeg);
        number.max = String(limit.maxDeg);
        // a side that cannot move is not shown: min 0 -> 0..1 (starts at the left), max 0 -> -1..0
        slider.min = limit.minDeg === 0 ? "0" : "-1";
        slider.max = limit.maxDeg === 0 ? "0" : "1";
      } else {
        slider.disabled = number.disabled = true;
        row.classList.add("disabled");
      }
      const unit = document.createElement("span");
      unit.className = "muscle-unit";
      unit.textContent = "°";
      // the range in small text on both sides of the slider
      const range = document.createElement("div");
      range.className = "muscle-range";
      const lo = document.createElement("span");
      lo.className = "muscle-limit";
      const hi = document.createElement("span");
      hi.className = "muscle-limit";
      lo.textContent = limit ? String(limit.minDeg) : "";
      hi.textContent = limit ? String(limit.maxDeg) : "";
      range.append(lo, slider, hi);
      row.append(label, range, number, unit);
      det.appendChild(row);

      const select = () => this.onSelectBone?.(b.bone);
      slider.addEventListener("pointerdown", select);
      slider.addEventListener("focus", select);
      number.addEventListener("focus", select);
      slider.addEventListener("input", () => {
        if (!limit) return;
        this.onChange(m.name, Math.round(normalizedToDeg(Number(slider.value), limit) * 10) / 10);
      });
      number.addEventListener("change", () => {
        if (!limit) return;
        const v = Number(number.value);
        if (!Number.isFinite(v)) return;
        this.onChange(m.name, clampDeg(v, limit)); // editing never produces out-of-range values
      });
      this.rows.set(m.name, { name: m.name, limit, slider, number, el: row });
    }
  }

  /** Reflect values in the editors (skips the field that has focus while typing). */
  setValues(values: MuscleValues): void {
    for (const r of this.rows.values()) {
      const deg = r.limit ? (values[r.name] ?? 0) : 0;
      const n = r.limit ? degToNormalized(deg, r.limit) : 0;
      if (document.activeElement !== r.slider) r.slider.value = String(n);
      if (document.activeElement !== r.number) r.number.value = String(Math.round(deg * 10) / 10);
      r.el.classList.toggle("nonzero", deg !== 0);
    }
  }

  /** Open the group containing the bone, highlight its heading and slider rows, and scroll to it. */
  focusBone(bone: string | undefined): void {
    for (const [name, ui] of this.boneUi) ui.heading.classList.toggle("selected", name === bone);
    for (const r of this.rows.values()) r.el.classList.toggle("selected", bone !== undefined && r.name.startsWith(bone + "."));
    if (!bone) return;
    const ui = this.boneUi.get(bone);
    if (ui) {
      ui.group.open = true;
      // don't scroll while the user is operating the panel itself (selection came from a slider)
      if (!this.container.contains(document.activeElement)) ui.heading.scrollIntoView({ block: "nearest" });
    }
  }
}
