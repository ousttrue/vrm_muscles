import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bandGeometry } from "../src/gizmo/muscleGizmo";

describe("ring band geometry", () => {
  const stats = (g: THREE.BufferGeometry) => {
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    let rMin = Infinity, rMax = 0, zMin = Infinity, zMax = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i));
      rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
      zMin = Math.min(zMin, p.getZ(i)); zMax = Math.max(zMax, p.getZ(i));
    }
    return { triangles: p.count / 3, rMin, rMax, zMin, zMax };
  };

  it("full circle: 4 faces per segment, no end caps, rectangular cross-section", () => {
    const s = stats(bandGeometry(0, Math.PI * 2, 96, 0.96, 1.04, 0.0125));
    expect(s.triangles).toBe(96 * 4 * 2);
    expect(s.rMin).toBeCloseTo(0.96, 6);
    expect(s.rMax).toBeCloseTo(1.04, 6);
    expect(s.zMin).toBeCloseTo(-0.0125, 6);
    expect(s.zMax).toBeCloseTo(0.0125, 6);
  });

  it("partial arc (range): closed at both ends, spans [min, max]", () => {
    const a0 = -85 * (Math.PI / 180), a1 = 90 * (Math.PI / 180);
    const g = bandGeometry(a0, a1, 48, 0.945, 1.055, 0.02);
    expect(stats(g).triangles).toBe(48 * 4 * 2 + 2 * 2);
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const a = Math.atan2(p.getY(i), p.getX(i));
      expect(a).toBeGreaterThanOrEqual(a0 - 1e-6);
      expect(a).toBeLessThanOrEqual(a1 + 1e-6);
    }
  });
});
