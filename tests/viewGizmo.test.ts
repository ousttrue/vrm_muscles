import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { axisView, clickedEnd, nearestTurn, type AxisEnd } from "../src/ui/viewGizmo";

const ENDS = [0, 1, 2].flatMap((axis) => ([1, -1] as const).map((sign): AxisEnd => ({ axis, sign })));

describe("view gizmo", () => {
  it("looks from the clicked end of the axis, and from the other end when it is already there", () => {
    for (const end of ENDS) {
      const { theta, phi } = axisView(end);
      const dir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
      expect(dir.getComponent(end.axis) * end.sign).toBeCloseTo(1, 6);
      expect(clickedEnd(end, dir)).toEqual({ axis: end.axis, sign: -end.sign });
      expect(clickedEnd(end, new THREE.Vector3(1, 1, 1).normalize())).toEqual(end);
    }
  });
  it("turns the short way round", () => {
    expect(nearestTurn(-3, Math.PI)).toBeCloseTo(-Math.PI, 9);
    expect(nearestTurn(3, Math.PI)).toBeCloseTo(Math.PI, 9);
    expect(nearestTurn(0.5, 0)).toBe(0);
  });
});
