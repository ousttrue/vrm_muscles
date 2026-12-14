import * as THREE from "three";

const HOVER_COLOR = 0xffff00; // yellow (as in vrm-pose)
const SELECT_COLOR = 0xff66cc; // pink (as in vrm-pose)

/**
 * Wireframe outlines on per-bone boxes: pink for the selected bone, yellow for the hovered one
 * (the selected bone stays pink while hovered). Lines are created lazily as children of the box.
 */
export class BoxOutlines {
  private readonly hoverMat: THREE.LineBasicMaterial;
  private readonly selectMat: THREE.LineBasicMaterial;
  private readonly lines = new Map<string, THREE.LineSegments>();
  private hovered: string | undefined;
  private selected: string | undefined;

  /** @param throughSurface draw on top of everything (for boxes hidden inside a skinned body). */
  constructor(
    private readonly boxes: ReadonlyMap<string, THREE.Mesh>,
    throughSurface: boolean,
  ) {
    const opts = { depthTest: !throughSurface, transparent: throughSurface };
    this.hoverMat = new THREE.LineBasicMaterial({ color: HOVER_COLOR, ...opts });
    this.selectMat = new THREE.LineBasicMaterial({ color: SELECT_COLOR, ...opts });
  }

  setHover(bone: string | undefined): void {
    if (bone === this.hovered) return;
    const prev = this.hovered;
    this.hovered = bone;
    this.refresh(prev);
    this.refresh(bone);
  }

  setSelected(bone: string | undefined): void {
    if (bone === this.selected) return;
    const prev = this.selected;
    this.selected = bone;
    this.refresh(prev);
    this.refresh(bone);
  }

  private refresh(bone: string | undefined): void {
    if (!bone) return;
    const mat = bone === this.selected ? this.selectMat : bone === this.hovered ? this.hoverMat : undefined;
    let line = this.lines.get(bone);
    if (!mat) {
      if (line) line.visible = false;
      return;
    }
    const box = this.boxes.get(bone);
    if (!box) return;
    if (!line) {
      line = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), mat);
      line.renderOrder = 998;
      line.raycast = () => {}; // not pickable
      box.add(line);
      this.lines.set(bone, line);
    }
    line.material = mat;
    line.visible = true;
  }

  dispose(): void {
    for (const l of this.lines.values()) {
      l.removeFromParent();
      l.geometry.dispose();
    }
    this.lines.clear();
    this.hoverMat.dispose();
    this.selectMat.dispose();
  }
}
