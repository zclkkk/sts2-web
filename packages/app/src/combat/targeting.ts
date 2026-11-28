import { N, G, $ } from '../game';
import { v2, bezier, lerp, tween, safe } from './nodes';
import { invalidate } from '../store';

const NCreature = N('Combat.NCreature');

export const mouse = { x: 960, y: 540 };

export const arrow = {
  visible: false,
  from: null as any, // node whose GlobalPosition the arrow starts from, or a fixed point
  fromPos: v2(),
  to: v2(),
  head: { x: 0, y: 0, rot: 0, scale: 0.95 },
  segments: Array.from({ length: 19 }, () => ({ x: 0, y: 0, rot: 0, scale: 0.28 })),
  color: [1, 1, 1] as number[],
};
let headTw: any = null;
/** NTargetingArrow._Process / UpdateArrowPosition / UpdateSegments. */
function updateArrow() {
  const from = arrow.from ? arrow.from.GlobalPosition : arrow.fromPos;
  arrow.to = v2(mouse.x, mouse.y);
  const t = arrow.to, h = arrow.head;
  const back = v2(0, 88).Rotated(h.rot);
  h.x = t.X + back.X; h.y = t.Y + back.Y;
  const fin = v2(0, 40).Rotated(h.rot);
  const end = v2(t.X + fin.X, t.Y + fin.Y);
  const c = v2(from.X - (h.x - from.X) * 0.25, from.Y > 540 ? h.y + (h.y - from.Y) * 0.5 : h.y * 0.75 + from.Y * 0.25);
  h.rot = Math.atan2(t.Y - c.Y, t.X - c.X) + Math.PI / 2;
  const seg = arrow.segments;
  for (let i = 0; i < 19; i++) {
    const p = bezier(from, end, c, i / 20);
    seg[i].scale = lerp(0.28, 0.42, (i * 2) / 19);
    seg[i].x = p.X; seg[i].y = p.Y;
    seg[i].rot = i === 0 ? (p.Y > 540 ? 0 : Math.PI) : Math.atan2(p.Y - seg[i - 1].y, p.X - seg[i - 1].x) + Math.PI / 2;
  }
  seg[0].rot = Math.atan2(seg[0].y - seg[1].y, seg[0].x - seg[1].x) - Math.PI / 2;
}
function arrowHighlight(on: boolean, enemy = true) {
  headTw?.Kill();
  if (on) {
    headTw = tween();
    headTw.TweenProperty(arrow.head, 'scale', 1.05, 1).SetEase(1).SetTrans(6);
    arrow.color = enemy ? [0xe6 / 255, 0x1e / 255, 0x1b / 255] : [0x36 / 255, 0xc7 / 255, 0x8a / 255];
  } else {
    arrow.head.scale = 0.95;
    arrow.color = [1, 1, 1];
  }
}

export const TM = { None: 0, ReleaseMouseToTarget: 1, ClickMouseToTarget: 2 };
class TargetManager {
  mode = TM.None;
  private validType = 0;
  hovered: any = null;
  private exitEarly: (() => boolean) | null = null;
  private filter: ((n: any) => boolean) | null = null;
  private resolve: ((n: any) => void) | null = null;
  private stop: (() => void) | null = null;
  onHover: ((c: any) => void) | null = null;
  onUnhover: ((c: any) => void) | null = null;
  get IsInSelection() { return this.mode !== TM.None; }
  StartTargeting(type: number, from: any, mode: number, exitEarly: (() => boolean) | null, filter: ((n: any) => boolean) | null = null) {
    this.validType = type;
    arrow.from = from && 'xf' in from ? from : null;
    arrow.fromPos = from && !('xf' in from) ? from : v2();
    arrow.visible = true;
    arrowHighlight(false);
    this.exitEarly = exitEarly;
    this.filter = filter;
    this.mode = mode;
    const p = new Promise<any>((r) => { this.resolve = r; });
    safe(() => G.RunManager.Instance.InputSynchronizer.SyncLocalIsTargeting(true), null);
    // NCreature.OnTargetingStarted: a creature already under the mouse becomes the target
    for (const cv of creatureViews()) if (cv.IsFocused) this.OnNodeHovered(cv);
    this.stop = $.onFrame(() => {
      if (!this.IsInSelection) return false;
      if (this.exitEarly?.()) { this.FinishTargeting(true); return false; }
      updateArrow();
    });
    updateArrow();
    invalidate();
    return p;
  }
  /** NTargetManager._Input: left release / click confirms, right click cancels. */
  button(btn: number, down: boolean) {
    if (!this.IsInSelection) return;
    let finish = false, cancel = false;
    if (btn === 0 && !down) {
      if (this.mode === TM.ReleaseMouseToTarget) { if (this.hovered) finish = true; else this.mode = TM.ClickMouseToTarget; }
      else if (this.mode === TM.ClickMouseToTarget) finish = true;
    } else if (btn === 2) { finish = down; cancel = true; }
    if (this.exitEarly?.()) { finish = true; cancel = true; }
    if (finish) this.FinishTargeting(cancel);
  }
  CancelTargeting() { if (this.IsInSelection) this.FinishTargeting(true); }
  private FinishTargeting(cancel: boolean) {
    const r = this.resolve, node = cancel ? null : this.hovered;
    this.resolve = null;
    this.exitEarly = null;
    this.mode = TM.None;
    this.stop?.();
    arrow.visible = false;
    arrow.from = null;
    arrowHighlight(false);
    this.hovered?.HideMultiselectReticle?.();
    this.hovered = null;
    safe(() => G.RunManager.Instance.InputSynchronizer.SyncLocalIsTargeting(false), null);
    invalidate();
    r?.(node);
  }
  private allowed(node: any) {
    if (this.filter && !this.filter(node)) return false;
    const c = node?.Entity;
    if (!c) return true;
    const T = G.TargetType;
    switch (this.validType) {
      case T.AnyEnemy: return c.Side === G.CombatSide.Enemy;
      case T.AnyPlayer: return c.IsPlayer && !c.IsDead;
      case T.AnyAlly: return c.IsPlayer && !c.IsDead && !G.LocalContext.IsMe$Player(c.Player);
      default: return true;
    }
  }
  AllowedToTargetNode(node: any) { return this.allowed(node); }
  OnNodeHovered(node: any) {
    if (!this.IsInSelection || !this.allowed(node)) return;
    if (!(node instanceof NCreature)) {
      // any other node (the merchant, for a TargetedNoCreature potion) is the target as it is; the arrow lights up green
      this.hovered = node;
      arrowHighlight(true, false);
      invalidate();
      return;
    }
    const c = node.Entity, pre = { v: null as any };
    if (!G.Hook.ShouldAllowTargeting(c.CombatState, c, pre)) { safe(() => G.TaskHelper.RunSafely(pre.v.AfterTargetingBlockedVfx(c)), null); return; }
    this.hovered = node;
    arrowHighlight(true, c.IsEnemy);
    node.ShowSingleSelectReticle();
    this.onHover?.(node);
    invalidate();
  }
  OnNodeUnhovered(node: any) {
    if (!this.IsInSelection || !this.allowed(node)) return;
    if (!(node instanceof NCreature)) { this.hovered = null; arrowHighlight(false); invalidate(); return; }
    this.onUnhover?.(node);
    if (this.hovered === node) this.hovered = null;
    arrowHighlight(false);
    node.HideSingleSelectReticle();
    invalidate();
  }
}
export const targetManager = new TargetManager();
/** Creature views of the current combat room (room-view.ts CreatureView), registered there. */
export const creatureViewsRef = { get: (): any[] => [] };
export const creatureViews = () => creatureViewsRef.get();
