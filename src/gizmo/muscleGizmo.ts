import * as THREE from "three";
import { ringAxisInParent, type MuscleValues } from "../muscles/compose";
import { DEG2RAD, quatFromAxisAngleRad, quatMul, quatRotate, RAD2DEG, vecTurnY180, wrapRad, type Quat, type Vec3 } from "../muscles/math";
import type { BoneDef, MuscleDef } from "../muscles/profile";
import { clampDeg } from "../muscles/range";
import type { LoadedModel } from "../vrm/model";

const RING_COLORS = [0xff6b6b, 0x5fd38a, 0x6ba8ff];
const RING_RADIUS_PX = [90, 74, 58];
const PICK_PX = 9;
const SEGMENTS = 96;
/** Ring band cross-section, relative to the ring radius: width (radial) and height (along the axis). */
const BAND_W = 0.08;
const BAND_H = 0.025;
const ARC_W = 0.11;
const ARC_H = 0.04;
/** Range sector opacity; the sector is shown only while its ring is hovered or dragged. */
const SECTOR_OPACITY = 0.25;

/**
 * A band along the unit circle in the XY plane from angle a0 to a1 with a rectangular cross-section
 * (radius rIn..rOut, z -h..h), closed at the ends when it is not a full circle. Flat normals.
 */
export function bandGeometry(a0: number, a1: number, n: number, rIn: number, rOut: number, h: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const corner = (a: number, r: number, z: number) => [Math.cos(a) * r, Math.sin(a) * r, z];
  const quad = (p: number[], q: number[], r: number[], t: number[]) => pos.push(...p, ...q, ...r, ...p, ...r, ...t);
  for (let i = 0; i < n; i++) {
    const s = a0 + ((a1 - a0) * i) / n;
    const e = a0 + ((a1 - a0) * (i + 1)) / n;
    quad(corner(s, rOut, -h), corner(e, rOut, -h), corner(e, rOut, h), corner(s, rOut, h)); // outer
    quad(corner(s, rIn, h), corner(e, rIn, h), corner(e, rIn, -h), corner(s, rIn, -h)); // inner
    quad(corner(s, rIn, h), corner(s, rOut, h), corner(e, rOut, h), corner(e, rIn, h)); // top (+z)
    quad(corner(s, rIn, -h), corner(e, rIn, -h), corner(e, rOut, -h), corner(s, rOut, -h)); // bottom
  }
  if (Math.abs(a1 - a0) < Math.PI * 2 - 1e-9) {
    for (const [a, sign] of [[a0, -1], [a1, 1]] as const) {
      const c = [corner(a, rIn, -h), corner(a, rOut, -h), corner(a, rOut, h), corner(a, rIn, h)] as const;
      if (sign > 0) quad(c[0], c[1], c[2], c[3]);
      else quad(c[3], c[2], c[1], c[0]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Preferred child bone, used to find the direction a bone points in. */
function childCandidates(bone: string): string[] {
  const side = bone.startsWith("left") ? "left" : bone.startsWith("right") ? "right" : "";
  const base = bone.slice(side.length);
  const s = (n: string) => side + n;
  const map: Record<string, string[]> = {
    spine: ["chest", "upperChest", "neck"],
    chest: ["upperChest", "neck"],
    upperChest: ["neck"],
    neck: ["head"],
    Shoulder: [s("UpperArm")],
    UpperArm: [s("LowerArm")],
    LowerArm: [s("LowerArmTwist"), s("Hand")], // LowerArmTwist: lowerarm_twist experiment only
    LowerArmTwist: [s("Hand")],
    Hand: [s("MiddleProximal"), s("IndexProximal")],
    UpperLeg: [s("LowerLeg")],
    LowerLeg: [s("Foot")],
    Foot: [s("Toes")],
    ThumbMetacarpal: [s("ThumbProximal")],
    ThumbProximal: [s("ThumbDistal")],
  };
  const m = /^(Index|Middle|Ring|Little)(Proximal|Intermediate)$/.exec(base);
  if (m) return [s(m[1] + (m[2] === "Proximal" ? "Intermediate" : "Distal"))];
  return map[base] ?? [];
}

const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);
const tuple = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

interface Ring {
  muscle: MuscleDef;
  index: number;
  group: THREE.Group; // local frame: X = reference (0°), Z = axis, rotation +θ from X towards Y
  full: THREE.Mesh;
  arc: THREE.Mesh;
  sector: THREE.Mesh;
  handle: THREE.Mesh;
  /** Line from the ring center to the handle, shown while dragging. */
  spoke: THREE.Line;
  label: HTMLDivElement;
  color: number;
  /** Updated every frame. */
  axisWorld: THREE.Vector3;
  refWorld: THREE.Vector3;
  radius: number;
}

export interface MuscleGizmoOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement; // element that receives pointer events and hosts the labels (position: relative)
  scene: THREE.Scene;
  getValues: () => MuscleValues;
  onChange: (muscle: string, deg: number) => void;
  /** Called while a ring is being dragged, so orbit controls can be disabled. */
  onDragState?: (dragging: boolean) => void;
  onSelect?: (bone: string | undefined) => void;
}

/**
 * FK gizmo: one rotation ring per enabled muscle of the selected bone (gimbal structure).
 * Dragging ring i changes only θ_i, clamped to [min, max].
 */
export class MuscleGizmo {
  private model: LoadedModel | undefined;
  private selected: BoneDef | undefined;
  private rings: Ring[] = [];
  private readonly root = new THREE.Group();
  private readonly joints: THREE.Points;
  /** Selectable joints: bones with enabled muscles, plus "hips" (root). */
  private jointBones: string[] = [];
  private selectedName: string | undefined;
  private hover: Ring | undefined;
  private drag:
    | { ring: Ring; startDeg: number; startAngle: number; mode: "plane" | "screen"; startPx: THREE.Vector2; tangentPx: THREE.Vector2; accum: number }
    | undefined;
  private readonly labelLayer: HTMLDivElement;
  /** Name of the hovered bone, next to the pointer. */
  private readonly hoverLabel: HTMLDivElement;

  constructor(private readonly opt: MuscleGizmoOptions) {
    this.root.renderOrder = 1000;
    opt.scene.add(this.root);
    const jg = new THREE.BufferGeometry();
    this.joints = new THREE.Points(
      jg,
      new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, color: 0xffd866, depthTest: false, transparent: true, opacity: 0.85 }),
    );
    this.joints.renderOrder = 999;
    this.joints.frustumCulled = false;
    opt.scene.add(this.joints);

    this.labelLayer = document.createElement("div");
    this.labelLayer.className = "gizmo-labels";
    opt.dom.appendChild(this.labelLayer);
    this.hoverLabel = document.createElement("div");
    this.hoverLabel.className = "gizmo-label hover-label";
    this.hoverLabel.hidden = true;
    this.labelLayer.appendChild(this.hoverLabel);

    // Capture phase so we run before OrbitControls (which listens on the canvas).
    opt.dom.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    opt.dom.addEventListener("pointermove", this.onPointerMove);
    opt.dom.addEventListener("pointerleave", () => this.setHoverBone(undefined));
    window.addEventListener("pointerup", this.onPointerUp);
  }

  setModel(model: LoadedModel | undefined): void {
    this.model = model;
    this.jointBones = model
      ? model.effective.profile.bones.filter((b) => this.node(b.bone) && b.muscles.some((m) => model.effective.limits.has(m.name))).map((b) => b.bone)
      : [];
    if (model && this.node("hips")) this.jointBones.unshift("hips");
    this.joints.geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(this.jointBones.length * 3), 3));
    this.select(undefined);
  }

  get selectedBone(): string | undefined {
    return this.selectedName;
  }

  select(bone: string | undefined): void {
    for (const r of this.rings) {
      this.root.remove(r.group);
      r.group.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      r.label.remove();
    }
    this.rings = [];
    this.hover = undefined;
    this.selected = bone && this.model ? this.model.effective.profile.boneMap.get(bone) : undefined;
    this.selectedName = bone && this.model && (this.selected || bone === "hips") ? bone : undefined;
    if (this.selected && this.model) {
      this.selected.muscles.forEach((m, index) => {
        if (!this.model!.effective.limits.has(m.name)) return; // disabled: no ring
        this.rings.push(this.makeRing(m, index));
      });
    }
    this.model?.setSelected?.(this.selectedName);
    this.opt.onSelect?.(this.selectedName);
  }

  private node(bone: string): THREE.Object3D | null {
    return this.model?.getBoneNode(bone) ?? null;
  }

  /** Spec frame (VRM 1.0 T-Pose, facing +Z) <-> the normalized bone's local frame. Self-inverse. */
  private toLocal(v: Vec3): Vec3 {
    return this.model?.turnedY180 ? vecTurnY180(v) : v;
  }

  private makeRing(muscle: MuscleDef, index: number): Ring {
    const lim = this.model!.effective.limits.get(muscle.name)!;
    const color = RING_COLORS[index % RING_COLORS.length]!;
    const group = new THREE.Group();

    // Shaded (lit, plus emissive so it stays bright) and drawn on top of the model.
    const mat = (opacity: number) =>
      new THREE.MeshLambertMaterial({
        color,
        emissive: new THREE.Color(color).multiplyScalar(0.55),
        depthTest: false,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
      });
    // full ring: a thin band; range arc: slightly wider and taller, opaque
    const full = new THREE.Mesh(bandGeometry(0, Math.PI * 2, SEGMENTS, 1 - BAND_W / 2, 1 + BAND_W / 2, BAND_H / 2), mat(0.35));
    const arcN = Math.max(2, Math.ceil(((lim.maxDeg - lim.minDeg) / 360) * SEGMENTS));
    const arc = new THREE.Mesh(
      bandGeometry(lim.minDeg * DEG2RAD, lim.maxDeg * DEG2RAD, arcN, 1 - ARC_W / 2, 1 + ARC_W / 2, ARC_H / 2),
      mat(1),
    );
    // radial ticks: 0° (T-Pose) longer, min / max shorter
    const tick = (deg: number, inner: number, outer: number, opacity: number) => {
      const a = deg * DEG2RAD;
      const m = new THREE.Mesh(new THREE.BoxGeometry(outer - inner, ARC_W * 0.35, ARC_H * 1.4), mat(opacity));
      m.position.set(Math.cos(a) * (inner + outer) / 2, Math.sin(a) * (inner + outer) / 2, 0);
      m.rotation.z = a;
      return m;
    };
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 16, 10),
      new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
    );
    const ticks = [tick(0, 0.78, 1.22, 1), tick(lim.minDeg, 0.9, 1.1, 0.9), tick(lim.maxDeg, 0.9, 1.1, 0.9)];
    // range of motion as a translucent sector from the center to the band
    const sector = new THREE.Mesh(
      new THREE.CircleGeometry(1 - ARC_W / 2, arcN, lim.minDeg * DEG2RAD, (lim.maxDeg - lim.minDeg) * DEG2RAD),
      new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: SECTOR_OPACITY, side: THREE.DoubleSide }),
    );
    sector.renderOrder = 999; // under the bands, ticks and handle
    group.add(sector);
    for (const o of [full, arc, ...ticks]) {
      o.renderOrder = 1000;
      group.add(o);
    }
    handle.renderOrder = 1001; // nothing depth-tests: draw the handle last so it stays visible
    group.add(handle);
    const spoke = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0)]),
      new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }), // same color as the handle
    );
    spoke.renderOrder = 1001;
    spoke.visible = false;
    group.add(spoke);
    this.root.add(group);

    const label = document.createElement("div");
    label.className = "gizmo-label";
    label.style.borderColor = `#${color.toString(16).padStart(6, "0")}`;
    this.labelLayer.appendChild(label);
    return { muscle, index, group, full, arc, sector, handle, spoke, label, color, axisWorld: new THREE.Vector3(), refWorld: new THREE.Vector3(), radius: 0.1 };
  }

  /** Direction the bone points to in the spec frame (T-Pose). */
  private boneDirSpec(bone: string): Vec3 {
    const n = this.node(bone);
    if (!n) return [0, 1, 0];
    for (const c of childCandidates(bone)) {
      const cn = this.node(c);
      if (cn && cn.parent === n && cn.position.lengthSq() > 1e-12) return this.toLocal(tuple(cn.position.clone().normalize()));
    }
    if (n.position.lengthSq() > 1e-12) return this.toLocal(tuple(n.position.clone().normalize()));
    return [0, 1, 0];
  }

  private worldPerPixel(at: THREE.Vector3): number {
    const cam = this.opt.camera;
    const dist = at.distanceTo(cam.position);
    return (2 * dist * Math.tan((cam.fov * DEG2RAD) / 2)) / Math.max(1, this.opt.dom.clientHeight);
  }

  /** Call every frame after the pose has been applied (and vrm.update). */
  update(): void {
    const model = this.model;
    // joints
    const pos = this.joints.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (model && pos) {
      const w = new THREE.Vector3();
      this.jointBones.forEach((b, i) => {
        this.node(b)!.getWorldPosition(w);
        pos.setXYZ(i, w.x, w.y, w.z);
      });
      pos.needsUpdate = true;
    }
    this.joints.visible = !!model;
    if (!model || !this.selected) return;

    const node = this.node(this.selected.bone);
    if (!node || !node.parent) return;
    node.updateWorldMatrix(true, false);
    const center = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    // the muscles' frame: the parent bone, unless the model says otherwise (lowerarm_twist constraint mode)
    const frame = model.gizmoParent?.(this.selected.bone) ?? node.parent;
    const parentQ = frame.getWorldQuaternion(new THREE.Quaternion());
    const values = this.opt.getValues();
    const enabled = (n: string) => model.effective.limits.has(n);
    const dir = this.boneDirSpec(this.selected.bone);
    const wpp = this.worldPerPixel(center);

    for (const ring of this.rings) {
      const b = this.selected;
      // Outer gimbal frame in the spec space: F = Q(a1,θ1)…Q(a_{i-1},θ_{i-1})
      let F: Quat = [0, 0, 0, 1];
      for (let i = 0; i < ring.index; i++) {
        const m = b.muscles[i]!;
        const deg = enabled(m.name) ? (values[m.name] ?? 0) : 0;
        F = quatMul(F, quatFromAxisAngleRad(m.axis, deg * DEG2RAD));
      }
      const axisSpec = ringAxisInParent(b, values, ring.index, enabled);
      // Reference (0°) direction: bone direction projected onto the ring plane; "up" (or front) for twist rings.
      const a = ring.muscle.axis;
      let r0 = projectPerp(dir, a);
      if (!r0) r0 = projectPerp(Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], a)!;
      const refSpec = quatRotate(F, r0);

      ring.axisWorld.copy(v3(this.toLocal(axisSpec))).applyQuaternion(parentQ).normalize();
      ring.refWorld.copy(v3(this.toLocal(refSpec))).applyQuaternion(parentQ).normalize();
      const yWorld = new THREE.Vector3().crossVectors(ring.axisWorld, ring.refWorld);
      ring.radius = RING_RADIUS_PX[ring.index % RING_RADIUS_PX.length]! * wpp;

      ring.group.position.copy(center);
      ring.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ring.refWorld, yWorld, ring.axisWorld));
      ring.group.scale.setScalar(ring.radius);

      const deg = values[ring.muscle.name] ?? 0;
      const ha = deg * DEG2RAD;
      ring.handle.position.set(Math.cos(ha), Math.sin(ha), 0);
      ring.spoke.rotation.z = ha; // center -> handle
      ring.spoke.visible = this.drag?.ring === ring;
      const active = this.drag?.ring === ring || this.hover === ring;
      ring.sector.visible = active; // range sector only for the hovered / dragged ring
      const arcMat = ring.arc.material as THREE.MeshLambertMaterial;
      arcMat.color.set(active ? 0xffffff : ring.color);
      arcMat.emissive.set(active ? 0x999999 : new THREE.Color(ring.color).multiplyScalar(0.55));
      ring.handle.scale.setScalar(active ? 1.4 : 1);

      // label at the handle
      const hp = ring.handle.getWorldPosition(new THREE.Vector3());
      const s = this.toScreen(hp);
      ring.label.textContent = `${ring.muscle.name} ${formatDeg(deg)}°`;
      ring.label.style.transform = `translate(${s.x + 10}px, ${s.y - 8}px)`;
      ring.label.classList.toggle("active", active);
      // while dragging, show only the dragged ring's label (the others would cover the ring)
      ring.label.hidden = !!this.drag && this.drag.ring !== ring;
    }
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
    const ndc = new THREE.Vector2((px.x / this.opt.dom.clientWidth) * 2 - 1, -(px.y / this.opt.dom.clientHeight) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.opt.camera);
    return rc.ray;
  }

  /** Screen-space distance from px to each ring; returns the closest within PICK_PX. */
  private pickRing(px: THREE.Vector2): Ring | undefined {
    let best: Ring | undefined;
    let bestD = PICK_PX;
    for (const ring of this.rings) {
      ring.group.updateMatrixWorld(true);
      let prev: THREE.Vector2 | undefined;
      for (let i = 0; i <= SEGMENTS; i++) {
        const a = (i / SEGMENTS) * Math.PI * 2;
        const s = this.toScreen(new THREE.Vector3(Math.cos(a), Math.sin(a), 0).applyMatrix4(ring.group.matrixWorld));
        if (prev) {
          const d = distToSegment(px, prev, s);
          if (d < bestD) {
            bestD = d;
            best = ring;
          }
        }
        prev = s;
      }
    }
    return best;
  }

  private pickJoint(px: THREE.Vector2): string | undefined {
    let best: string | undefined;
    let bestD = PICK_PX + 2;
    const w = new THREE.Vector3();
    for (const b of this.jointBones) {
      const d = this.toScreen(this.node(b)!.getWorldPosition(w)).distanceTo(px);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** A selectable bone whose geometry is under the pointer (models that support pickBone). */
  private pickBody(px: THREE.Vector2): string | undefined {
    const bone = this.model?.pickBone?.(this.ray(px));
    return bone && this.jointBones.includes(bone) ? bone : undefined;
  }

  /** Signed angle (rad) of the pointer around the ring axis, measured from the reference direction. */
  private planeAngle(ring: Ring, px: THREE.Vector2): number | undefined {
    const center = ring.group.position;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(ring.axisWorld, center);
    const hit = this.ray(px).intersectPlane(plane, new THREE.Vector3());
    if (!hit) return undefined;
    const v = hit.sub(center);
    if (v.lengthSq() < 1e-12) return undefined;
    const y = new THREE.Vector3().crossVectors(ring.axisWorld, ring.refWorld);
    return Math.atan2(v.dot(y), v.dot(ring.refWorld));
  }

  /** Hover outline (model) and the bone-name label next to the pointer. */
  private setHoverBone(bone: string | undefined, px?: THREE.Vector2): void {
    this.model?.setHover?.(bone);
    const l = this.hoverLabel;
    l.hidden = !bone;
    if (!bone || !px) return;
    l.textContent = bone;
    l.style.transform = `translate(${px.x + 14}px, ${px.y + 10}px)`; // px: pixels in the viewport
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.model) return;
    const px = this.pointer(e);
    const ring = this.pickRing(px);
    if (ring) {
      this.setHoverBone(undefined);
      e.stopPropagation();
      e.preventDefault();
      const values = this.opt.getValues();
      const startDeg = values[ring.muscle.name] ?? 0;
      const viewDir = new THREE.Vector3().subVectors(ring.group.position, this.opt.camera.position).normalize();
      const edgeOn = Math.abs(viewDir.dot(ring.axisWorld)) < 0.2;
      const startAngle = this.planeAngle(ring, px);
      // screen-space tangent at the handle, in px per radian
      const a = startDeg * DEG2RAD;
      const p0 = new THREE.Vector3(Math.cos(a), Math.sin(a), 0).applyMatrix4(ring.group.matrixWorld);
      const p1 = new THREE.Vector3(Math.cos(a + 0.01), Math.sin(a + 0.01), 0).applyMatrix4(ring.group.matrixWorld);
      const tangentPx = this.toScreen(p1).sub(this.toScreen(p0)).divideScalar(0.01);
      this.drag = {
        ring,
        startDeg,
        startAngle: startAngle ?? 0,
        mode: edgeOn || startAngle === undefined ? "screen" : "plane",
        startPx: px,
        tangentPx,
        accum: 0,
      };
      this.opt.dom.setPointerCapture?.(e.pointerId);
      this.opt.onDragState?.(true);
      return;
    }
    const joint = this.pickJoint(px) ?? this.pickBody(px);
    if (joint) {
      e.stopPropagation();
      e.preventDefault();
      this.select(joint === this.selectedName ? undefined : joint);
    } else if (this.selectedName) {
      // left click on the background: deselect (the root gizmo's handles stop the event before this)
      this.select(undefined);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const px = this.pointer(e);
    const d = this.drag;
    if (!d) {
      this.hover = this.pickRing(px);
      const bone = this.hover ? undefined : (this.pickJoint(px) ?? this.pickBody(px));
      this.setHoverBone(bone, px);
      this.opt.dom.style.cursor = this.hover || bone ? "pointer" : "";
      return;
    }
    let deltaRad: number;
    if (d.mode === "plane") {
      const ang = this.planeAngle(d.ring, px);
      if (ang === undefined) return;
      // accumulate unwrapped angle so dragging past ±180° keeps working
      d.accum += wrapRad(ang - d.startAngle);
      d.startAngle = ang;
      deltaRad = d.accum;
    } else {
      const t = d.tangentPx;
      const len2 = t.lengthSq();
      if (len2 < 1e-6) return;
      deltaRad = px.clone().sub(d.startPx).dot(t) / len2;
    }
    const lim = this.model!.effective.limits.get(d.ring.muscle.name)!;
    const deg = Math.round(clampDeg(d.startDeg + deltaRad * RAD2DEG, lim) * 10) / 10;
    this.opt.onChange(d.ring.muscle.name, deg);
  };

  private onPointerUp = () => {
    if (!this.drag) return;
    this.drag = undefined;
    this.opt.onDragState?.(false);
  };
}

function projectPerp(v: Vec3, a: Vec3): Vec3 | undefined {
  const d = v[0] * a[0] + v[1] * a[1] + v[2] * a[2];
  const p: Vec3 = [v[0] - d * a[0], v[1] - d * a[1], v[2] - d * a[2]];
  const l = Math.hypot(p[0], p[1], p[2]);
  return l < 0.2 ? undefined : [p[0] / l, p[1] / l, p[2] / l];
}

function distToSegment(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const ab = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}

function formatDeg(d: number): string {
  return (Math.round(d * 10) / 10).toFixed(1);
}
