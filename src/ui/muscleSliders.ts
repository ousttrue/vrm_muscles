import type { MuscleLimit, Profile } from "../muscles/profile";
import { clampDeg, degToNormalized, normalizedToDeg } from "../muscles/range";
import type { MuscleValues } from "../muscles/compose";

interface Row {
  name: string;
  limit: MuscleLimit | undefined; // undefined = disabled
  slider: HTMLInputElement;
  number: HTMLInputElement;
}

/**
 * Per-muscle editors grouped by bone: a slider for the normalized value (-1..1)
 * and a number field for degrees (the canonical value).
 */
export class MuscleSliders {
  private rows = new Map<string, Row>();
  private groups = new Map<string, HTMLDetailsElement>();

  constructor(
    private readonly container: HTMLElement,
    private readonly onChange: (muscle: string, deg: number) => void,
  ) {}

  build(profile: Profile, limits: ReadonlyMap<string, MuscleLimit>, presentBones: (bone: string) => boolean): void {
    this.container.replaceChildren();
    this.rows.clear();
    this.groups.clear();
    for (const b of profile.bones) {
      const det = document.createElement("details");
      det.className = "bone-group";
      const sum = document.createElement("summary");
      sum.textContent = b.bone;
      if (!presentBones(b.bone)) {
        sum.textContent += "（モデルにない）";
        det.classList.add("absent");
      }
      det.appendChild(sum);
      for (const m of b.muscles) {
        const limit = limits.get(m.name);
        const row = document.createElement("div");
        row.className = "muscle-row";
        const label = document.createElement("span");
        label.className = "muscle-name";
        label.textContent = m.movement;
        label.title = limit ? `${m.name} [${limit.minDeg}, ${limit.maxDeg}]°` : `${m.name}（無効）`;
        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = "-1";
        slider.max = "1";
        slider.step = "0.001";
        const number = document.createElement("input");
        number.type = "number";
        number.step = "0.1";
        if (limit) {
          number.min = String(limit.minDeg);
          number.max = String(limit.maxDeg);
        } else {
          slider.disabled = number.disabled = true;
          row.classList.add("disabled");
        }
        const unit = document.createElement("span");
        unit.textContent = "°";
        row.append(label, slider, number, unit);
        det.appendChild(row);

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
        this.rows.set(m.name, { name: m.name, limit, slider, number });
      }
      this.groups.set(b.bone, det);
      this.container.appendChild(det);
    }
  }

  /** Reflect values in the editors (skips the field that has focus while typing). */
  setValues(values: MuscleValues): void {
    for (const r of this.rows.values()) {
      const deg = r.limit ? (values[r.name] ?? 0) : 0;
      const n = r.limit ? degToNormalized(deg, r.limit) : 0;
      if (document.activeElement !== r.slider) r.slider.value = String(n);
      if (document.activeElement !== r.number) r.number.value = String(Math.round(deg * 10) / 10);
      r.number.parentElement!.classList.toggle("nonzero", deg !== 0);
    }
  }

  /** Open and scroll to a bone's group. */
  focusBone(bone: string | undefined): void {
    for (const [name, det] of this.groups) det.classList.toggle("selected", name === bone);
    if (!bone) return;
    const det = this.groups.get(bone);
    if (det) {
      det.open = true;
      det.scrollIntoView({ block: "nearest" });
    }
  }
}
