import * as THREE from "three";
import { DEG2RAD } from "../muscles/math";
import { AXIS_COLORS, axisParam, distToSegment, makeArrow } from "./axisArrow";

const PICK_PX = 12;
const CLICK_PX = 4;
const ARROW_PX = 90;
const ARROW_PICK_PX = 9;
/** An arrow seen (nearly) end-on is not shown: the pointer cannot say how far to move along it. */
const END_ON = 0.985;

export interface PointHandle {
  id: string;
  color: number;
  /** Diameter in px. */
  size: number;
  shape: "sphere" | "box" | "diamond";
  /** World position; undefined: not shown. */
  position: () => THREE.Vector3 | undefined;
  /** A line is drawn from here to the handle. */
  lineFrom?: () => THREE.Vector3;
  /** The first press only picks it (`onPick`); it can be dragged once it is selected. */
  pickFirst?: boolean;
  /** World rotation of the axes of its move gizmo, shown while it is selected. */
  axes?: () => THREE.Quaternion;
}

export interface PointDrag {
  /** Where the handle is dragged to: along the arrow, or in the plane through its start that faces the camera. */
  world: THREE.Vector3;
  /** Pointer movement since the start (px, y down). */
  dx: number;
  dy: number;
}

export interface PointHandlesOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  scene: THREE.Scene;
  onStart: (id: string) => void;
  onDrag: (id: string, drag: PointDrag) => void;
  /** `clicked`: the handle itself was pressed and not moved. */
  onEnd: (id: string, clicked: boolean) => void;
  /** A `pickFirst` handle was pressed; undefined: a press elsewhere, while a move gizmo was shown. */
  onPick?: (id: string | undefined) => void;
  onHover?: (id: string | undefined) => void;
}

/**
 * Points of constant screen size to drag. The selected one has a move gizmo: arrows along its own axes, and the point
 * itself moves freely, facing the camera. Create it before the other gizmos: it takes the pointer first.
 */
export class PointHandles {
  private readonly group = new THREE.Group();
  private handles: Array<
    PointHandle & { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; line?: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial> }
  > = [];
  private readonly shapes = { sphere: new THREE.SphereGeometry(0.5, 16, 12), box: new THREE.BoxGeometry(0.85, 0.85, 0.85), diamond: new THREE.OctahedronGeometry(0.6) };
  private hover: string | undefined;
  private drag:
    | { id: string; start: THREE.Vector2; moved: boolean; axes?: THREE.Quaternion; axis?: number; at: (px: THREE.Vector2) => THREE.Vector3 | undefined }
    | undefined;
  private selected: string | undefined;
  private readonly arrows = [0, 1, 2].map(makeArrow);
  private readonly moveGizmo = new THREE.Group().add(...this.arrows);
  private hoverAxis: number | undefined;

  constructor(private readonly opt: PointHandlesOptions) {
    this.moveGizmo.traverse((o) => (o.renderOrder = 1008));
    this.moveGizmo.visible = false;
    opt.scene.add(this.group, this.moveGizmo);
    opt.dom.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    opt.dom.addEventListener("pointermove", this.onPointerMove, { capture: true });
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
  }

  set(handles: readonly PointHandle[]): void {
    for (const h of this.handles) {
      h.mesh.material.dispose();
      h.line?.geometry.dispose();
      h.line?.material.dispose();
    }
    this.group.clear();
    this.setHover(undefined);
    this.selected = undefined;
    this.handles = handles.map((h) => {
      const mesh = new THREE.Mesh(this.shapes[h.shape], new THREE.MeshBasicMaterial({ color: h.color, depthTest: false, transparent: true, opacity: 0.85 }));
      mesh.renderOrder = 1010;
      this.group.add(mesh);
      if (!h.lineFrom) return { ...h, mesh };
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([mesh.position, mesh.position]), new THREE.LineBasicMaterial({ color: h.color, depthTest: false, transparent: true, opacity: 0.6 }));
      line.renderOrder = 1009;
      line.frustumCulled = false;
      this.group.add(line);
      return { ...h, mesh, line };
    });
    this.update();
  }

  /** Show the move gizmo of this handle, and let it be dragged (`pickFirst`). `onPick` is not called. */
  select(id: string | undefined): void {
    this.selected = id;
    this.hoverAxis = undefined;
  }

  get selectedId(): string | undefined {
    return this.selected;
  }

  setColor(id: string, color: number): void {
    const h = this.handles.find((x) => x.id === id);
    if (h) h.color = color;
  }

  update(): void {
    for (const h of this.handles) {
      const p = h.position();
      h.mesh.visible = !!p;
      if (h.line) h.line.visible = !!p;
      if (!p) continue;
      h.mesh.position.copy(p);
      h.mesh.scale.setScalar(h.size * this.worldPerPixel(p));
      h.mesh.material.color.set((this.drag ? (this.drag.axis === undefined ? this.drag.id : undefined) : this.hover) === h.id ? 0xffffff : h.color);
      if (h.line) {
        h.line.geometry.setFromPoints([h.lineFrom!(), p]);
        h.line.material.color.copy(h.mesh.material.color);
      }
    }
    this.updateMoveGizmo();
  }

  private updateMoveGizmo() {
    const h = this.handles.find((x) => x.id === this.selected);
    this.moveGizmo.visible = !!h?.axes && h.mesh.visible;
    if (!h?.axes || !this.moveGizmo.visible) return;
    const at = h.mesh.position;
    this.moveGizmo.position.copy(at);
    // while dragging the axes stay as they were: the limb turns, the line of the drag does not
    this.moveGizmo.quaternion.copy(this.drag?.axes ?? h.axes());
    this.moveGizmo.scale.setScalar(ARROW_PX * this.worldPerPixel(at));
    const view = at.clone().sub(this.opt.camera.position).normalize();
    this.arrows.forEach((arrow, i) => {
      arrow.visible = this.drag?.axis === i || Math.abs(view.dot(this.axisWorld(i))) < END_ON;
      const color = (this.drag ? this.drag.axis : this.hoverAxis) === i ? 0xffffff : AXIS_COLORS[i]!;
      for (const c of arrow.children) (c as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.color.set(color);
    });
  }

  private axisWorld(axis: number): THREE.Vector3 {
    return new THREE.Vector3().setComponent(axis, 1).applyQuaternion(this.moveGizmo.quaternion);
  }

  private pickArrow(px: THREE.Vector2): number | undefined {
    if (!this.moveGizmo.visible || this.selected === undefined) return undefined;
    const from = this.toScreen(this.moveGizmo.position);
    let best: number | undefined;
    let bestD = ARROW_PICK_PX;
    this.arrows.forEach((arrow, i) => {
      if (!arrow.visible) return;
      const tip = this.moveGizmo.position.clone().addScaledVector(this.axisWorld(i), this.moveGizmo.scale.x);
      const d = distToSegment(px, from, this.toScreen(tip));
      if (d < bestD) [bestD, best] = [d, i];
    });
    return best;
  }

  private worldPerPixel(p: THREE.Vector3): number {
    const cam = this.opt.camera;
    return (2 * p.distanceTo(cam.position) * Math.tan((cam.fov * DEG2RAD) / 2)) / Math.max(1, this.opt.dom.clientHeight);
  }

  private pointer(e: PointerEvent): THREE.Vector2 {
    const r = this.opt.dom.getBoundingClientRect();
    return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  toScreen(p: THREE.Vector3): THREE.Vector2 {
    const v = p.clone().project(this.opt.camera);
    return new THREE.Vector2(((v.x + 1) / 2) * this.opt.dom.clientWidth, ((1 - v.y) / 2) * this.opt.dom.clientHeight);
  }

  private ray(px: THREE.Vector2): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px.x / this.opt.dom.clientWidth) * 2 - 1, 1 - (px.y / this.opt.dom.clientHeight) * 2), this.opt.camera);
    return rc.ray;
  }

  private pick(px: THREE.Vector2) {
    let best: (typeof this.handles)[number] | undefined;
    let bestD = Infinity;
    for (const h of this.handles) {
      if (!h.mesh.visible) continue;
      const d = this.toScreen(h.mesh.position).distanceTo(px);
      if (d <= Math.max(PICK_PX, h.size / 2 + 2) && d < bestD) [bestD, best] = [d, h];
    }
    return best;
  }

  private setHover(id: string | undefined) {
    if (id === this.hover) return;
    this.hover = id;
    this.opt.onHover?.(id);
  }

  /** Along an arrow: the point of its line nearest to the pointer. */
  private alongAxis(px: THREE.Vector2, from: THREE.Vector3, axis: THREE.Vector3) {
    const t0 = axisParam(from, axis, this.ray(px));
    if (t0 === undefined) return undefined;
    return (now: THREE.Vector2) => {
      const t = axisParam(from, axis, this.ray(now));
      return t === undefined ? undefined : from.clone().addScaledVector(axis, t - t0);
    };
  }

  /** In the plane that faces the camera. */
  private inViewPlane(px: THREE.Vector2, from: THREE.Vector3) {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.opt.camera.getWorldDirection(new THREE.Vector3()), from);
    const hit = (p: THREE.Vector2) => this.ray(p).intersectPlane(plane, new THREE.Vector3()) ?? undefined;
    const at = hit(px);
    if (!at) return undefined;
    const grab = from.clone().sub(at);
    return (now: THREE.Vector2) => hit(now)?.add(grab);
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const px = this.pointer(e);
    const h = this.pick(px);
    const axis = h ? undefined : this.pickArrow(px);
    if (!h && axis === undefined) {
      if (this.moveGizmo.visible) this.opt.onPick?.(undefined); // the press goes on to what is there
      return;
    }
    const id = h?.id ?? this.selected!;
    const from = (h?.mesh ?? this.moveGizmo).position.clone();
    const at = axis === undefined ? this.inViewPlane(px, from) : this.alongAxis(px, from, this.axisWorld(axis));
    if (!at) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur(); // an edited text box is finished first
    if (h?.pickFirst && id !== this.selected) {
      this.opt.onPick?.(id);
      return;
    }
    const axes = this.moveGizmo.visible && id === this.selected ? this.moveGizmo.quaternion.clone() : undefined;
    this.drag = { id, start: px, moved: false, at, ...(axes ? { axes } : {}), ...(axis !== undefined ? { axis } : {}) };
    this.opt.onStart(id);
  };

  private onPointerMove = (e: PointerEvent) => {
    const px = this.pointer(e);
    const d = this.drag;
    if (!d) {
      const h = e.buttons === 0 ? this.pick(px) : undefined;
      this.setHover(h?.id);
      this.hoverAxis = e.buttons === 0 && !h ? this.pickArrow(px) : undefined;
      if (h || this.hoverAxis !== undefined) {
        this.opt.dom.style.cursor = h?.pickFirst && h.id !== this.selected ? "pointer" : "grab";
        e.stopImmediatePropagation(); // the other gizmos would highlight what is behind
      }
      return;
    }
    e.stopImmediatePropagation();
    if (!d.moved && px.distanceTo(d.start) < CLICK_PX) return;
    d.moved = true;
    const world = d.at(px);
    if (world) this.opt.onDrag(d.id, { world, dx: px.x - d.start.x, dy: px.y - d.start.y });
  };

  private onPointerUp = () => {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    this.opt.onEnd(d.id, !d.moved && d.axis === undefined);
  };
}
