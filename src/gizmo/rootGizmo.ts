import * as THREE from "three";
import { DEG2RAD, quatFromAxisAngleRad, quatMul, quatNormalize, wrapRad, type Quat, type Vec3 } from "../muscles/math";

const AXES: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const COLORS = [0xff5555, 0x55dd55, 0x5588ff];
const ARROW_PX = 110;
const RING_PX = 75;
const PICK_PX = 9;
const SEGMENTS = 72;

export interface RootState {
  position: Vec3;
  rotation: Quat;
}

export interface RootGizmoOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  scene: THREE.Scene;
  /** Current root (world position of hips and rotation). */
  getRoot: () => RootState | undefined;
  onChange: (root: RootState) => void;
  onDragState?: (dragging: boolean) => void;
}

type Handle = { kind: "move" | "rotate"; axis: number };

/**
 * Root (hips) gizmo: translate along world axes and rotate about world axes.
 * Only the root has free rotation; bones with muscles never do.
 */
export class RootGizmo {
  private readonly group = new THREE.Group();
  private readonly arrows: THREE.Group[] = [];
  private readonly rings: THREE.Line[] = [];
  private active = false;
  private hover: Handle | undefined;
  private drag: { handle: Handle; start: RootState; startParam: number; accum: number } | undefined;

  constructor(private readonly opt: RootGizmoOptions) {
    AXES.forEach((a, i) => {
      const color = COLORS[i]!;
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
      const lmat = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true });
      // arrow along +X in local space, rotated to the axis
      const arrow = new THREE.Group();
      const shaft = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.85, 0, 0)]), lmat);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.15, 12), mat);
      cone.position.set(0.925, 0, 0);
      cone.rotation.z = -Math.PI / 2;
      arrow.add(shaft, cone);
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(...a));
      this.arrows.push(arrow);
      // ring in the plane perpendicular to the axis
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= SEGMENTS; k++) {
        const t = (k / SEGMENTS) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(t), Math.sin(t), 0));
      }
      const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lmat.clone());
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...a));
      this.rings.push(ring);
      this.group.add(arrow, ring);
    });
    this.group.traverse((o) => (o.renderOrder = 1001));
    this.group.visible = false;
    opt.scene.add(this.group);

    opt.dom.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    opt.dom.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.group.visible = active;
    this.drag = undefined;
  }

  update(): void {
    const root = this.active ? this.opt.getRoot() : undefined;
    this.group.visible = !!root;
    if (!root) return;
    const center = new THREE.Vector3(...root.position);
    this.group.position.copy(center);
    const wpp = this.worldPerPixel(center);
    this.arrows.forEach((a, i) => {
      a.scale.setScalar(ARROW_PX * wpp);
      this.highlight(a, { kind: "move", axis: i });
    });
    this.rings.forEach((r, i) => {
      r.scale.setScalar(RING_PX * wpp);
      this.highlight(r, { kind: "rotate", axis: i });
    });
  }

  private highlight(o: THREE.Object3D, h: Handle) {
    const cur = this.drag?.handle ?? this.hover;
    const on = !!cur && cur.kind === h.kind && cur.axis === h.axis;
    o.traverse((c) => {
      const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (m && "color" in m) m.color.set(on ? 0xffffff : COLORS[h.axis]!);
    });
  }

  private worldPerPixel(at: THREE.Vector3): number {
    const cam = this.opt.camera;
    return (2 * at.distanceTo(cam.position) * Math.tan((cam.fov * DEG2RAD) / 2)) / Math.max(1, this.opt.dom.clientHeight);
  }

  private toScreen(p: THREE.Vector3): THREE.Vector2 {
    const v = p.clone().project(this.opt.camera);
    return new THREE.Vector2(((v.x + 1) / 2) * this.opt.dom.clientWidth, ((1 - v.y) / 2) * this.opt.dom.clientHeight);
  }

  private pointer(e: PointerEvent): THREE.Vector2 {
    const r = this.opt.dom.getBoundingClientRect();
    return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  private ray(px: THREE.Vector2): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px.x / this.opt.dom.clientWidth) * 2 - 1, -(px.y / this.opt.dom.clientHeight) * 2 + 1), this.opt.camera);
    return rc.ray;
  }

  private pick(px: THREE.Vector2): Handle | undefined {
    if (!this.group.visible) return undefined;
    this.group.updateMatrixWorld(true);
    let best: Handle | undefined;
    let bestD = PICK_PX;
    const center = this.toScreen(this.group.position);
    this.arrows.forEach((a, i) => {
      const tip = this.toScreen(new THREE.Vector3(1, 0, 0).applyMatrix4(a.matrixWorld));
      const d = distToSegment(px, center, tip);
      if (d < bestD) [bestD, best] = [d, { kind: "move", axis: i }];
    });
    this.rings.forEach((r, i) => {
      let prev: THREE.Vector2 | undefined;
      for (let k = 0; k <= SEGMENTS; k++) {
        const t = (k / SEGMENTS) * Math.PI * 2;
        const s = this.toScreen(new THREE.Vector3(Math.cos(t), Math.sin(t), 0).applyMatrix4(r.matrixWorld));
        if (prev) {
          const d = distToSegment(px, prev, s);
          if (d < bestD) [bestD, best] = [d, { kind: "rotate", axis: i }];
        }
        prev = s;
      }
    });
    return best;
  }

  /** move: parameter along the axis line closest to the pointer ray. rotate: angle in the ring plane. */
  private param(h: Handle, px: THREE.Vector2, center: THREE.Vector3): number | undefined {
    const axis = new THREE.Vector3(...AXES[h.axis]!);
    const ray = this.ray(px);
    if (h.kind === "move") {
      // closest points between the ray and the axis line
      const w0 = center.clone().sub(ray.origin);
      const b = axis.dot(ray.direction);
      const d = axis.dot(w0);
      const e = ray.direction.dot(w0);
      const denom = 1 - b * b;
      if (denom < 1e-6) return undefined;
      return (b * e - d) / denom;
    }
    const hit = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(axis, center), new THREE.Vector3());
    if (!hit) return undefined;
    const v = hit.sub(center);
    const ref = new THREE.Vector3(...AXES[(h.axis + 1) % 3]!);
    const y = new THREE.Vector3().crossVectors(axis, ref);
    return Math.atan2(v.dot(y), v.dot(ref));
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.active) return;
    const px = this.pointer(e);
    const h = this.pick(px);
    const root = this.opt.getRoot();
    if (!h || !root) return;
    const startParam = this.param(h, px, new THREE.Vector3(...root.position));
    if (startParam === undefined) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    this.drag = { handle: h, start: { position: [...root.position], rotation: [...root.rotation] }, startParam, accum: 0 };
    this.opt.onDragState?.(true);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.active) return;
    const px = this.pointer(e);
    const d = this.drag;
    if (!d) {
      this.hover = this.pick(px);
      if (this.hover) this.opt.dom.style.cursor = "pointer";
      return;
    }
    const center = new THREE.Vector3(...d.start.position);
    const p = this.param(d.handle, px, center);
    if (p === undefined) return;
    const axis = AXES[d.handle.axis]!;
    if (d.handle.kind === "move") {
      const delta = p - d.startParam;
      const pos = d.start.position.map((c, i) => round(c + axis[i]! * delta, 4)) as unknown as Vec3;
      this.opt.onChange({ position: pos, rotation: d.start.rotation });
    } else {
      d.accum += wrapRad(p - d.startParam);
      d.startParam = p;
      const q = quatNormalize(quatMul(quatFromAxisAngleRad(axis, d.accum), d.start.rotation));
      this.opt.onChange({ position: d.start.position, rotation: q.map((c) => round(c, 6)) as unknown as Quat });
    }
  };

  private onPointerUp = () => {
    if (!this.drag) return;
    this.drag = undefined;
    this.opt.onDragState?.(false);
  };
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function distToSegment(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const ab = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}
