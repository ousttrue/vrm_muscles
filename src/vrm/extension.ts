// Reads the SYNKAI_humanoid_muscles glTF extension. Pure: no three.js dependency.
import { DEFAULT_PROFILE_ID, type ModelOverrides, type Profile } from "../muscles/profile";
import { parseMusclesObject } from "../pose/json";
import { defaultContext, type Diagnostic } from "../pose/pose";

export const EXTENSION_NAME = "SYNKAI_humanoid_muscles";

export interface NamedPose {
  name: string;
  muscles: Record<string, number>;
}

export interface MuscleExtension {
  /** True if the model carries the extension. False: default profile, no overrides. */
  present: boolean;
  overrides: Pick<ModelOverrides, "limits" | "disabled">;
  poses: NamedPose[];
  diagnostics: Diagnostic[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** @param gltfJson the parsed glTF JSON (e.g. gltf.parser.json). */
export function readMuscleExtension(gltfJson: unknown, profile: Profile): MuscleExtension {
  const result: MuscleExtension = { present: false, overrides: {}, poses: [], diagnostics: [] };
  const diag = result.diagnostics;
  if (!isRecord(gltfJson)) return result;
  const exts = gltfJson.extensions;
  const ext = isRecord(exts) ? exts[EXTENSION_NAME] : undefined;
  if (ext === undefined) return result;
  result.present = true;
  if (!isRecord(ext)) {
    diag.push({ severity: "error", message: `${EXTENSION_NAME} must be an object; ignored` });
    return result;
  }
  const req = gltfJson.extensionsRequired;
  if (Array.isArray(req) && req.includes(EXTENSION_NAME)) {
    diag.push({ severity: "warning", message: `${EXTENSION_NAME} should not be listed in extensionsRequired` });
  }
  if (ext.specVersion !== "0.1") {
    diag.push({ severity: "warning", message: `specVersion "${String(ext.specVersion)}" is not 0.1; reading as 0.1` });
  }
  if (ext.profile !== profile.id) {
    const id = String(ext.profile);
    diag.push({
      severity: ext.profile === DEFAULT_PROFILE_ID ? "warning" : "error",
      message: `profile "${id}" is not supported; using ${profile.id}`,
    });
  }

  if (ext.limits !== undefined) {
    if (!isRecord(ext.limits)) diag.push({ severity: "error", message: "limits must be an object" });
    else {
      const limits: Record<string, { min: number; max: number }> = {};
      for (const [name, v] of Object.entries(ext.limits)) {
        if (isRecord(v) && typeof v.min === "number" && typeof v.max === "number") limits[name] = { min: v.min, max: v.max };
        else diag.push({ severity: "error", message: `limits."${name}" must be { "min": number, "max": number }` });
      }
      result.overrides.limits = limits;
    }
  }

  if (ext.disabled !== undefined) {
    if (!Array.isArray(ext.disabled) || !ext.disabled.every((x) => typeof x === "string")) {
      diag.push({ severity: "error", message: "disabled must be an array of muscle names" });
    } else {
      result.overrides.disabled = ext.disabled as string[];
    }
  }

  if (ext.poses !== undefined) {
    if (!Array.isArray(ext.poses)) diag.push({ severity: "error", message: "poses must be an array" });
    else {
      // Pose values are validated against the plain profile here; model limits are applied when the pose is used.
      const ctx = defaultContext(profile);
      ext.poses.forEach((p, i) => {
        if (!isRecord(p) || typeof p.name !== "string") {
          diag.push({ severity: "error", message: `poses[${i}] must have a string "name"` });
          return;
        }
        const d: Diagnostic[] = [];
        const muscles = parseMusclesObject(p.muscles ?? {}, ctx, d);
        for (const x of d) diag.push({ ...x, message: `poses["${p.name}"]: ${x.message}` });
        result.poses.push({ name: p.name, muscles });
      });
    }
  }
  return result;
}
