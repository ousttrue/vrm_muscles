import * as THREE from "three";
import { DEG2RAD } from "../muscles/math";

const PICK_PX = 12;
const CLICK_PX = 4;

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
}

export interface PointDrag {
  /** Where the handle is dragged to: in the plane through its start that faces the camera. */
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
  /** `moved` false: it was a click. */
  onEnd: (id: string, moved: boolean) => void;
  onHover?: (id: string | undefined) => void;
}

/** Points of constant screen size to drag. Create it before the other gizmos: it takes the pointer first. */
export class PointHandles {
  private readonly group = new THREE.Group();
  private handles: Array<
    PointHandle & { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; line?: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial> }
  > = [];
  private readonly shapes = { sphere: new THREE.SphereGeometry(0.5, 16, 12), box: new THREE.BoxGeometry(0.85, 0.85, 0.85), diamond: new THREE.OctahedronGeometry(0.6) };
  private hover: string | undefined;
  private drag: { id: string; plane: THREE.Plane; grab: THREE.Vector3; start: THREE.Vector2; moved: boolean } | undefined;

  constructor(private readonly opt: PointHandlesOptions) {
    opt.scene.add(this.group);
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

  setColor(id: string, color: number): void {
    const h = this.handles.find((x) => x.id === id);
    if (h) h.color = color;
  }

  update(): void {
    const cam = this.opt.camera;
    for (const h of this.handles) {
      const p = h.position();
      h.mesh.visible = !!p;
      if (h.line) h.line.visible = !!p;
      if (!p) continue;
      const wpp = (2 * p.distanceTo(cam.position) * Math.tan((cam.fov * DEG2RAD) / 2)) / Math.max(1, this.opt.dom.clientHeight);
      h.mesh.position.copy(p);
      h.mesh.scale.setScalar(h.size * wpp);
      h.mesh.material.color.set((this.drag?.id ?? this.hover) === h.id ? 0xffffff : h.color);
      if (h.line) {
        h.line.geometry.setFromPoints([h.lineFrom!(), p]);
        h.line.material.color.copy(h.mesh.material.color);
      }
    }
  }

  private pointer(e: PointerEvent): THREE.Vector2 {
    const r = this.opt.dom.getBoundingClientRect();
    return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  toScreen(p: THREE.Vector3): THREE.Vector2 {
    const v = p.clone().project(this.opt.camera);
    return new THREE.Vector2(((v.x + 1) / 2) * this.opt.dom.clientWidth, ((1 - v.y) / 2) * this.opt.dom.clientHeight);
  }

  private hit(px: THREE.Vector2, plane: THREE.Plane): THREE.Vector3 | null {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px.x / this.opt.dom.clientWidth) * 2 - 1, 1 - (px.y / this.opt.dom.clientHeight) * 2), this.opt.camera);
    return rc.ray.intersectPlane(plane, new THREE.Vector3());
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

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const px = this.pointer(e);
    const h = this.pick(px);
    if (!h) return;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.opt.camera.getWorldDirection(new THREE.Vector3()), h.mesh.position);
    const at = this.hit(px, plane);
    if (!at) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur(); // an edited text box is finished first
    this.drag = { id: h.id, plane, grab: h.mesh.position.clone().sub(at), start: px, moved: false };
    this.opt.onStart(h.id);
  };

  private onPointerMove = (e: PointerEvent) => {
    const px = this.pointer(e);
    const d = this.drag;
    if (!d) {
      const h = e.buttons === 0 ? this.pick(px) : undefined;
      this.setHover(h?.id);
      if (h) {
        this.opt.dom.style.cursor = "grab";
        e.stopImmediatePropagation(); // the other gizmos would highlight what is behind
      }
      return;
    }
    e.stopImmediatePropagation();
    if (!d.moved && px.distanceTo(d.start) < CLICK_PX) return;
    d.moved = true;
    const at = this.hit(px, d.plane);
    if (at) this.opt.onDrag(d.id, { world: at.add(d.grab), dx: px.x - d.start.x, dy: px.y - d.start.y });
  };

  private onPointerUp = () => {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    this.opt.onEnd(d.id, d.moved);
  };
}
