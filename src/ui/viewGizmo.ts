import * as THREE from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { AXIS_COLORS } from "../gizmo/axisArrow";

/** Around the target, as OrbitControls has it: theta from +Z towards +X, phi from +Y (rad). */
export interface ViewAngles {
  theta: number;
  phi: number;
}
/** Which end of an axis is looked at from: axis 0: X, 1: Y, 2: Z. */
export interface AxisEnd {
  axis: number;
  sign: 1 | -1;
}

const POLE_EPS = 1e-4;
const ALIGNED = 0.9999;
const TURN_MS = 200;
const RAD_PER_PX = 0.012;
const CLICK_PX = 3;
const ZOOM_PER_PX = 0.008;
const MIN_DISTANCE = 0.1;
const MAX_DISTANCE = 50;

const clampPhi = (phi: number) => Math.min(Math.PI - POLE_EPS, Math.max(POLE_EPS, phi));

/** The view from that end of the axis. From above and below, the front of the model is at the bottom / top. */
export function axisView({ axis, sign }: AxisEnd): ViewAngles {
  if (axis === 1) return { theta: 0, phi: clampPhi(sign > 0 ? 0 : Math.PI) };
  if (axis === 0) return { theta: (sign * Math.PI) / 2, phi: Math.PI / 2 };
  return { theta: sign > 0 ? 0 : Math.PI, phi: Math.PI / 2 };
}

/** The end to go to when `end` is clicked: the opposite one if the view (`dir`: target to camera, unit) is already there. */
export function clickedEnd(end: AxisEnd, dir: THREE.Vector3): AxisEnd {
  return dir.getComponent(end.axis) * end.sign > ALIGNED ? { axis: end.axis, sign: end.sign > 0 ? -1 : 1 } : end;
}

/** `to`, whole turns away, so that going there from `from` is the short way round. */
export function nearestTurn(from: number, to: number): number {
  return to + Math.round((from - to) / (2 * Math.PI)) * 2 * Math.PI;
}

// the model faces +Z, and +X is its left
const VIEW_NAMES = [["左側面", "右側面"], ["上", "下"], ["正面", "背面"]] as const;
const SIZE = 96;
const RADIUS = 34;
const BALL = 9;

export interface ViewGizmoOptions {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  viewport: HTMLElement;
}

/**
 * Navigation gizmo in the top right corner of the viewport, after Blender's: drag the ball to orbit, click an axis to
 * look along it (again: from the other side), drag the buttons to zoom and pan.
 */
export class ViewGizmo {
  readonly element = document.createElement("div");
  private readonly canvas = document.createElement("canvas");
  private readonly g: CanvasRenderingContext2D;
  private hover: AxisEnd | undefined;
  private inside = false;
  private drawn = "";
  private turn: { from: ViewAngles; to: ViewAngles; start: number; last: THREE.Vector3 } | undefined;

  constructor(private readonly opt: ViewGizmoOptions) {
    this.element.className = "view-gizmo";
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    this.g = this.canvas.getContext("2d")!;
    const zoom = this.button("ズーム（上下にドラッグ）", '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14M5 7h4M7 5v4"/>');
    const pan = this.button("視点の移動（ドラッグ）", '<path d="M8 1.5v13M1.5 8h13M6 3.5l2-2 2 2M6 12.5l2 2 2-2M3.5 6l-2 2 2 2M12.5 6l2 2-2 2"/>');
    this.element.append(this.canvas, zoom, pan);
    // Beside the viewport and not in it: the gizmos of the scene take the pointer from everything inside.
    const anchor = document.createElement("div");
    anchor.className = "view-gizmo-anchor";
    anchor.append(this.element);
    opt.viewport.after(anchor);

    this.onDrag(this.canvas, (dx, dy) => this.orbit(dx, dy), (e) => {
      const end = this.pick(e);
      if (end) this.lookFrom(clickedEnd(end, this.offset().normalize()));
    });
    this.onDrag(zoom, (_, dy) => this.zoom(Math.exp(dy * ZOOM_PER_PX)));
    this.onDrag(pan, (dx, dy) => this.pan(dx, dy));
    this.canvas.addEventListener("pointermove", (e) => {
      this.inside = true;
      this.hover = e.buttons === 0 ? this.pick(e) : undefined;
      this.canvas.title = this.hover ? `${VIEW_NAMES[this.hover.axis]![this.hover.sign > 0 ? 0 : 1]}から見る（もう一度クリックで反対側）` : "ドラッグで視点を回す";
    });
    this.canvas.addEventListener("pointerleave", () => {
      this.inside = false;
      this.hover = undefined;
    });
    this.element.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.001));
    }, { passive: false });
    this.element.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** Call every frame. */
  update(): void {
    const t = this.turn;
    if (t) {
      // moved by something else (the mouse, another rig): leave it there
      if (t.last.distanceToSquared(this.opt.camera.position) > 1e-12) this.turn = undefined;
      else {
        const k = Math.min(1, (performance.now() - t.start) / TURN_MS);
        const s = k * k * (3 - 2 * k);
        this.setAngles({ theta: t.from.theta + (t.to.theta - t.from.theta) * s, phi: t.from.phi + (t.to.phi - t.from.phi) * s });
        t.last.copy(this.opt.camera.position);
        if (k === 1) this.turn = undefined;
      }
    }
    this.draw();
  }

  private offset(): THREE.Vector3 {
    return this.opt.camera.position.clone().sub(this.opt.controls.target);
  }

  private setAngles({ theta, phi }: ViewAngles) {
    const { camera, controls } = this.opt;
    camera.position.setFromSphericalCoords(this.offset().length(), clampPhi(phi), theta).add(controls.target);
    controls.update();
  }

  private lookFrom(end: AxisEnd) {
    const from = new THREE.Spherical().setFromVector3(this.offset());
    const to = axisView(end);
    this.turn = { from, to: { theta: nearestTurn(from.theta, to.theta), phi: to.phi }, start: performance.now(), last: this.opt.camera.position.clone() };
  }

  private orbit(dx: number, dy: number) {
    const s = new THREE.Spherical().setFromVector3(this.offset());
    this.setAngles({ theta: s.theta - dx * RAD_PER_PX, phi: s.phi - dy * RAD_PER_PX });
  }

  private zoom(factor: number) {
    const { camera, controls } = this.opt;
    const o = this.offset();
    o.setLength(Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, o.length() * factor)));
    camera.position.copy(controls.target).add(o);
    controls.update();
  }

  /** The scene follows the pointer, at the depth of the target. */
  private pan(dx: number, dy: number) {
    const { camera, controls, viewport } = this.opt;
    const perPx = (2 * this.offset().length() * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, viewport.clientHeight);
    const move = new THREE.Vector3(-dx * perPx, dy * perPx, 0).applyQuaternion(camera.quaternion);
    camera.position.add(move);
    controls.target.add(move);
    controls.update();
  }

  private button(title: string, icon: string): HTMLElement {
    const b = document.createElement("div");
    b.className = "view-gizmo-button";
    b.title = title;
    b.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">${icon}</svg>`;
    return b;
  }

  private onDrag(el: HTMLElement, move: (dx: number, dy: number) => void, click?: (e: PointerEvent) => void) {
    let drag: { id: number; x: number; y: number; moved: boolean } | undefined;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      this.turn = undefined;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    });
    el.addEventListener("pointermove", (e) => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < CLICK_PX) return;
      drag = { ...drag, x: e.clientX, y: e.clientY, moved: true };
      move(dx, dy);
    });
    el.addEventListener("pointerup", (e) => {
      if (drag?.id !== e.pointerId) return;
      const { moved } = drag;
      drag = undefined;
      if (!moved) click?.(e);
    });
    el.addEventListener("lostpointercapture", () => (drag = undefined));
  }

  /** The six ends on the canvas (px), the farthest first. */
  private ends(): Array<AxisEnd & { x: number; y: number; depth: number }> {
    const inv = this.opt.camera.quaternion.clone().invert();
    return [0, 1, 2]
      .flatMap((axis) =>
        ([1, -1] as const).map((sign) => {
          const v = new THREE.Vector3().setComponent(axis, sign).applyQuaternion(inv);
          return { axis, sign, x: SIZE / 2 + v.x * RADIUS, y: SIZE / 2 - v.y * RADIUS, depth: v.z };
        }),
      )
      .sort((a, b) => a.depth - b.depth);
  }

  private pick(e: PointerEvent): AxisEnd | undefined {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const hit = this.ends().reverse().find((p) => Math.hypot(p.x - x, p.y - y) <= BALL + 1);
    return hit && { axis: hit.axis, sign: hit.sign };
  }

  private draw() {
    const dpr = window.devicePixelRatio;
    const key = JSON.stringify([this.opt.camera.quaternion.toArray(), this.hover, this.inside, dpr]);
    if (key === this.drawn) return;
    this.drawn = key;
    this.canvas.width = this.canvas.height = Math.round(SIZE * dpr);
    const g = this.g;
    g.scale(dpr, dpr);
    const circle = (x: number, y: number, r: number) => {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
    };
    if (this.inside) {
      circle(SIZE / 2, SIZE / 2, SIZE / 2);
      g.fillStyle = "rgba(255, 255, 255, 0.12)";
      g.fill();
    }
    g.font = "bold 11px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 2;
    for (const p of this.ends()) {
      const color = `#${AXIS_COLORS[p.axis]!.toString(16).padStart(6, "0")}`;
      const hovered = this.hover?.axis === p.axis && this.hover.sign === p.sign;
      g.strokeStyle = color;
      if (p.sign > 0) {
        g.beginPath();
        g.moveTo(SIZE / 2, SIZE / 2);
        g.lineTo(p.x, p.y);
        g.stroke();
      }
      circle(p.x, p.y, BALL - (p.sign > 0 ? 0 : 1));
      g.fillStyle = p.sign > 0 ? color : "#303236";
      g.fill();
      if (p.sign < 0) {
        g.globalAlpha = 0.35;
        g.fillStyle = color;
        g.fill();
        g.globalAlpha = 1;
        g.stroke();
      }
      if (p.sign < 0 && !hovered) continue;
      g.fillStyle = hovered ? "#fff" : "#111";
      g.fillText((p.sign < 0 ? "-" : "") + "XYZ"[p.axis], p.x, p.y + 0.5);
    }
  }
}
