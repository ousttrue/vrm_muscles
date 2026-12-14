import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { BoxOutlines } from "../src/vrm/outline";

describe("box outlines", () => {
  const boxes = new Map(["a", "b"].map((n) => [n, new THREE.Mesh(new THREE.BoxGeometry())] as const));
  const o = new BoxOutlines(boxes, false);
  const state = () =>
    Object.fromEntries(
      [...boxes].map(([n, box]) => {
        const l = box.children.find((c): c is THREE.LineSegments => c instanceof THREE.LineSegments);
        return [n, l?.visible ? "#" + (l.material as THREE.LineBasicMaterial).color.getHexString() : "-"];
      }),
    );

  it("selected = pink, hovered = yellow, selected stays pink when hovered", () => {
    expect(state()).toEqual({ a: "-", b: "-" });
    o.setSelected("a");
    expect(state()).toEqual({ a: "#ff66cc", b: "-" });
    o.setHover("b");
    expect(state()).toEqual({ a: "#ff66cc", b: "#ffff00" });
    o.setHover("a");
    expect(state()).toEqual({ a: "#ff66cc", b: "-" });
    o.setSelected(undefined);
    expect(state()).toEqual({ a: "#ffff00", b: "-" });
    o.setHover(undefined);
    expect(state()).toEqual({ a: "-", b: "-" });
  });
});
