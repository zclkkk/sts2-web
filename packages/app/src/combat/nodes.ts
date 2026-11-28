import { $ } from '../game';
import { invalidate } from '../store';
import { view } from '../view';

/** NodeUtil.IsDescendant over the web nodes' parent links. */
$.ext('MegaCrit.Sts2.Core.Nodes.GodotExtensions.NodeUtil').IsDescendant = (parent: any, node: any) => !!parent?.IsAncestorOf?.(node);
const Control = $.ext('Godot.Control');

export const v2 = (x = 0, y = 0) => new $.Vector2(x, y);
export const white = () => new $.Color(1, 1, 1, 1);
export const safe = <T,>(f: () => T, d: T) => { try { return f(); } catch { return d; } };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const tween = () => new $.WebTween();
/** Godot's Mathf.Lerp(a, b, delta * speed) per frame; capped so a long frame cannot overshoot. */
export const k = (dt: number, speed: number) => Math.min(1, dt * speed);
/** MathHelper.BezierCurve: quadratic Bézier through control point c. */
export function bezier(a: any, b: any, c: any, t: number) {
  const u = 1 - t;
  return v2(u * u * a.X + 2 * u * t * c.X + t * t * b.X, u * u * a.Y + 2 * u * t * c.Y + t * t * b.Y);
}

export interface Xf { x: number; y: number; rot: number; sx: number; sy: number }
/** AddChild / RemoveChild / Reparent / QueueFree and local ↔ global transforms for the web nodes. */
export function Web<B extends new (...a: any[]) => any>(Base: B) {
  return class extends Base {
    $parent: any = null;
    $kids: any[] = [];
    $freed = false;
    $onExit: (() => void)[] = [];
    Position = v2();
    Rotation = 0;
    Scale = v2(1, 1);
    Modulate = white();
    Visible = true;
    ZIndex = 0;
    get RotationDegrees() { return (this.Rotation * 180) / Math.PI; }
    set RotationDegrees(d: number) { this.Rotation = (d * Math.PI) / 180; }
    xf(): Xf {
      const l = { x: this.Position.X, y: this.Position.Y, rot: this.Rotation, sx: this.Scale.X, sy: this.Scale.Y };
      const p: Xf | null = this.$parent?.xf?.() ?? null;
      if (!p) return l;
      const c = Math.cos(p.rot), s = Math.sin(p.rot), x = l.x * p.sx, y = l.y * p.sy;
      return { x: p.x + x * c - y * s, y: p.y + x * s + y * c, rot: p.rot + l.rot, sx: p.sx * l.sx, sy: p.sy * l.sy };
    }
    get GlobalPosition() { const t = this.xf(); return v2(t.x, t.y); }
    set GlobalPosition(g: any) {
      const p: Xf | null = this.$parent?.xf?.() ?? null;
      if (!p) { this.Position = v2(g.X, g.Y); return; }
      const c = Math.cos(-p.rot), s = Math.sin(-p.rot), dx = g.X - p.x, dy = g.Y - p.y;
      this.Position = v2((dx * c - dy * s) / (p.sx || 1), (dx * s + dy * c) / (p.sy || 1));
    }
    /** Product of the modulates down the tree (Godot's CanvasItem modulate inheritance). */
    modulate(): number[] {
      const p = this.$parent?.modulate?.() ?? [1, 1, 1, 1], m = this.Modulate;
      return [p[0] * m.R, p[1] * m.G, p[2] * m.B, p[3] * m.A];
    }
    CallDeferred(method: string, args: any[]) {
      queueMicrotask(() => {
        if (this.$freed && method === 'AddChild') args[0]?.QueueFree?.();
        else if (!this.$freed) this[method](...args);
      });
    }
    AddChild(c: any) {
      // only web nodes live in this tree; the bridge draws its other VFX stand-ins (damage numbers, sparks) itself
      if (!c || c === this || !('$kids' in c)) return;
      c.$parent?.RemoveChild?.(c);
      this.$kids.push(c);
      c.$parent = this;
      c.$entered?.();
      this.$childEntered?.(c);
      invalidate();
    }
    RemoveChild(c: any) {
      const i = this.$kids.indexOf(c);
      if (i >= 0) this.$kids.splice(i, 1);
      if (c?.$parent === this) c.$parent = null;
      this.$childExited?.(c);
      invalidate();
    }
    GetParent() { return this.$parent; }
    GetChildren() { return [...this.$kids]; }
    GetChildCount() { return this.$kids.length; }
    GetIndex() { return this.$parent ? this.$parent.$kids.indexOf(this) : 0; }
    MoveChild(c: any, i: number) {
      const ks = this.$kids, j = ks.indexOf(c);
      if (j < 0) return;
      ks.splice(j, 1);
      ks.splice(i < 0 ? ks.length + 1 + i : Math.min(i, ks.length), 0, c);
      invalidate();
    }
    IsAncestorOf(n: any) { for (let p = n?.$parent; p; p = p.$parent) if (p === this) return true; return false; }
    IsNodeReady() { return !this.$freed; }
    IsInsideTree() { return !this.$freed && !!this.$parent; }
    Reparent(p: any, keepGlobal = true) {
      const g = this.xf();
      p.AddChild(this);
      if (keepGlobal) {
        this.GlobalPosition = v2(g.x, g.y);
        const pp: Xf | null = p.xf?.() ?? null;
        if (pp) { this.Rotation = g.rot - pp.rot; this.Scale = v2(g.sx / (pp.sx || 1), g.sy / (pp.sy || 1)); }
      }
    }
    QueueFree() {
      if (this.$freed) return;
      this.$freed = true;
      for (const c of [...this.$kids]) c.QueueFree?.();
      this.$parent?.RemoveChild(this);
      for (const f of this.$onExit.splice(0)) f();
    }
  };
}
/** A node property that follows the viewport (an anchor or offsets against its edges). */
export const pin = <T extends object>(n: T, prop: string, get: () => any): T => Object.defineProperty(n, prop, { get, set() {}, configurable: true });
/** A plain Control at a fixed position (the NCombatUi containers, CombatVfxContainer). */
export class ContainerNode extends Web(Control) {
  /** Full-rect containers (combat_ui.tscn anchors 0..1) are the frame: its centre is the viewport's. */
  Size = v2(1920, 1080);
  constructor(x = 0, y = 0, public label = '') { super(); this.Position = v2(x, y); }
  IsInsideTree() { return true; }
}

/** NCardPreviewContainer: a row of cards 325 px apart, centred 50 px below the middle. */
export class PreviewRow extends ContainerNode {
  $childEntered() {
    const n = this.$kids.length, cx = this.Size.X / 2, cy = this.Size.Y / 2 + 50;
    this.$kids.forEach((c: any, i: number) => { c.Position = v2(cx - ((n - 1) * 325) / 2 + 325 * i, cy); });
  }
}
/** NGridCardPreviewContainer: rows of cards (NCard.defaultSize + 25 px) as many as fit across the screen. */
export class PreviewGrid extends ContainerNode {
  private forced: number | null = null;
  ForceMaxColumnsUntilEmpty(n: number) { this.forced = n; }
  $childEntered() {
    const n = this.$kids.length, W = 325, H = 447;
    let cols = Math.floor(view.w / W);
    const rows = Math.ceil(n / cols);
    if (this.forced != null) cols = Math.min(cols, this.forced);
    const cx = this.Size.X / 2, cy = this.Size.Y / 2 + 50;
    this.$kids.forEach((c: any, i: number) => {
      const r = Math.floor(i / cols), col = i % cols, inRow = Math.min(cols, n - r * cols);
      c.Position = v2(cx - ((inRow - 1) * W) / 2 + W * col, cy - ((rows - 1) * H) / 2 + H * r);
    });
  }
  $childExited() { if (!this.$kids.length) this.forced = null; }
}
/** NMessyCardPreviewContainer: cards scattered by Poisson-disc samples (radius 150), restarting after 2 s of quiet. */
export class PreviewMessy extends ContainerNode {
  private samples: Iterator<number[]> | null = null;
  private resetAt = 0;
  $childEntered(c: any) {
    const now = performance.now();
    if (now > this.resetAt || !this.samples) this.samples = poisson(this.Size.X, this.Size.Y, 150);
    this.resetAt = now + 2000;
    let r = this.samples.next();
    if (r.done) { this.samples = poisson(this.Size.X, this.Size.Y, 150); r = this.samples.next(); }
    c.Position = v2(r.value[0], r.value[1]);
  }
}
function* poisson(w: number, h: number, radius: number): Generator<number[]> {
  const cell = radius / Math.SQRT2, gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), r2 = radius * radius;
  const grid: (number[] | null)[] = new Array(gw * gh).fill(null), active: number[][] = [];
  const add = (p: number[]) => { active.push(p); grid[Math.floor(p[1] / cell) * gw + Math.floor(p[0] / cell)] = p; return p; };
  const far = (p: number[]) => {
    const gx = Math.floor(p[0] / cell), gy = Math.floor(p[1] / cell);
    for (let y = Math.max(gy - 2, 0); y <= Math.min(gy + 2, gh - 1); y++)
      for (let x = Math.max(gx - 2, 0); x <= Math.min(gx + 2, gw - 1); x++) {
        const q = grid[y * gw + x];
        if (q && (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < r2) return false;
      }
    return true;
  };
  yield add([w / 2, h / 2]);
  while (active.length) {
    const i = Math.floor(Math.random() * active.length), v = active[i];
    let found = false;
    for (let j = 0; j < 30; j++) {
      const a = Math.PI * 2 * Math.random(), d = Math.sqrt(Math.random() * 3 * r2 + r2);
      const p = [v[0] + d * Math.cos(a), v[1] + d * Math.sin(a)];
      if (p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h && far(p)) { found = true; yield add(p); break; }
    }
    if (!found) { active[i] = active[active.length - 1]; active.pop(); }
  }
}
export const frame = () => new Promise<number>((r) => $.onFrame((dt: number) => { r(dt); return false; }));
