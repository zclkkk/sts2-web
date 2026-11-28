import { N, G, $ } from '../game';
import { type HolderView, type HandView } from './hand';
import { fracY, edge } from '../view';
import { mouse, targetManager, TM, creatureViews } from './targeting';
import { safe, v2, frame } from './nodes';
import { invalidate } from '../store';

const NThoughtBubbleVfx = N('Vfx.NThoughtBubbleVfx');

let cardsPlayedForFtue = 0;
export class MouseCardPlay {
  private cancelled = false;
  private trying = false;
  private target: any = null;
  private leftDown: boolean;
  private dragStartY = 0;
  private leftCancelZone = false;
  private done = false;
  constructor(public holder: HolderView, private hand: HandView, private skipDrag: boolean, private touch = false) { this.leftDown = !skipDrag; }
  get cardNode() { return this.holder.CardNode; }
  get card() { return this.cardNode?.Model ?? null; }
  private get playZone() {
    const n = fracY(0.75);
    if (this.skipDrag) return n + 100;
    return this.dragStartY > n ? Math.max(n, this.dragStartY - 100) : Math.min(n, this.dragStartY - 50);
  }
  private inPlayZone() { return mouse.y < this.playZone; }
  private inCancelZone() {
    if (mouse.y <= fracY(0.95)) { this.leftCancelZone = true; return false; }
    return this.leftCancelZone;
  }
  /** Left button state and right-click cancel (NMouseCardPlay._Input). */
  button(btn: number, down: boolean) {
    if (btn === 0) {
      this.leftDown = down;
      if (this.touch && !down) {
        const T = G.TargetType, single = this.card?.TargetType === T.AnyEnemy || this.card?.TargetType === T.AnyAlly;
        // A touch drag ends on release; it must not fall back to mouse click-to-target mode.
        if (!this.inPlayZone() || (single && !targetManager.hovered)) this.CancelPlayCard();
      }
    }
    else if (btn === 2 && down) this.CancelPlayCard();
  }
  Start() { void this.run(); }
  private async run() {
    if (!this.card || !this.cardNode) return;
    this.dragStartY = mouse.y;
    if (!this.skipDrag) {
      do await this.lerpToMouse();
      while (!this.inPlayZone() && !this.cancelled);
    }
    if (this.cancelled) return;
    const reason = { v: 0 }, preventer = { v: null as any };
    if (!this.card.CanPlay$2(reason, preventer)) {
      cannotPlayFtueCheck(this.card);
      this.CancelPlayCard();
      const line = safe(() => G.UnplayableReasonExtensions.GetPlayerDialogueLine(reason.v, preventer.v), null);
      if (line) NThoughtBubbleVfx.Create(safe(() => line.GetFormattedText(), ''), this.card.Owner.Creature, 1);
      return;
    }
    this.cardNode.CardHighlight.AnimFlash();
    const mode = this.skipDrag ? TM.ClickMouseToTarget : this.leftDown || this.touch ? TM.ReleaseMouseToTarget : TM.ClickMouseToTarget;
    this.tryShowEvokingOrbs();
    this.cardNode?.CardHighlight.AnimFlash();
    const T = G.TargetType, tt = this.card.TargetType;
    if (tt === T.AnyEnemy || tt === T.AnyAlly) await this.singleTargeting(mode, tt);
    else await this.multiTargeting(mode);
    if (this.cancelled) return;
    if (!this.inPlayZone()) this.CancelPlayCard();
    if (!this.cancelled) this.TryPlayCard(this.target);
  }
  private async lerpToMouse() {
    this.holder.SetTargetPosition(v2(mouse.x - this.hand.Position.X, mouse.y - this.hand.Position.Y));
    await frame();
  }
  /** NCardPlay.CenterCard. */
  private centerCard() {
    this.holder.SetTargetPosition(v2(960 - this.hand.Position.X, edge.b - (this.holder.Hitbox.Size.Y * 0.75) / 2 - this.hand.Position.Y));
    this.holder.SetTargetScale(v2(0.75, 0.75));
  }
  private async singleTargeting(mode: number, type: number) {
    if (this.cancelled) return;
    this.centerCard();
    const hover = (c: any) => this.cardNode?.SetPreviewTarget(c.Entity);
    targetManager.onHover = hover;
    targetManager.onUnhover = () => this.cardNode?.SetPreviewTarget(null);
    const node = await targetManager.StartTargeting(type, this.cardNode, mode, () => this.inCancelZone() || this.cancelled);
    if (targetManager.onHover === hover) targetManager.onHover = targetManager.onUnhover = null;
    if (node) this.target = node.Entity;
  }
  private async multiTargeting(mode: number) {
    let showing = false;
    const finished = mode === TM.ReleaseMouseToTarget ? () => !this.leftDown : () => this.leftDown;
    do {
      if (showing) { if (!this.inPlayZone()) { this.hideTargetingVisuals(); showing = false; } }
      else if (this.inPlayZone()) { this.showMultiTargetingVisuals(); showing = true; }
      await this.lerpToMouse();
    } while (!finished() && !this.cancelled && !this.inCancelZone());
    if (!this.cancelled && this.inCancelZone()) this.CancelPlayCard();
  }
  private TryPlayCard(target: any) {
    const card = this.card;
    if (!card) return;
    const T = G.TargetType, single = card.TargetType === T.AnyEnemy || card.TargetType === T.AnyAlly;
    if (single && !target) { this.CancelPlayCard(); return; }
    if (!safe(() => card.CanPlayTargeting(target), false)) { cannotPlayFtueCheck(card); this.CancelPlayCard(); return; }
    this.trying = true;
    const room = N('Rooms.NCombatRoom').Instance;
    if (room && single) room.LastTargetedCreature = target;
    else if (room && (card.TargetType === T.AllEnemies || card.TargetType === T.AllAllies)) room.LastTargetedCreature = null;
    let ok: boolean;
    try { ok = card.TryManualPlay(single ? target : null); }
    finally { this.trying = false; }
    if (ok) {
      if (++cardsPlayedForFtue === 8 && !safe(() => G.SaveManager.Instance.SeenFtue('cannot_play_card_ftue'), true)) G.SaveManager.Instance.MarkFtueAsComplete('cannot_play_card_ftue');
      if (single && this.holder.IsInsideTree()) this.holder.SetTargetPosition(v2(960, edge.b));
      this.cleanup();
      this.finish(true);
    } else this.CancelPlayCard();
  }
  CancelPlayCard() {
    if (this.trying || this.done) return;
    this.cardNode?.SetPreviewTarget(null);
    this.cleanup();
    this.finish(false);
    this.cancelled = true;
  }
  private finish(success: boolean) {
    if (this.done) return;
    this.done = true;
    this.hand.cardPlayFinished(this.holder, success);
  }
  private cleanup() {
    this.hideTargetingVisuals();
    this.hideEvokingOrbs();
    if (targetManager.IsInSelection) targetManager.CancelTargeting();
  }
  private hideTargetingVisuals() {
    for (const cv of creatureViews()) cv.HideMultiselectReticle();
    this.cardNode?.SetPreviewTarget(null);
    this.cardNode?.UpdateVisuals(this.card?.Pile?.Type ?? G.PileType.None, 0);
  }
  /** NCardPlay.ShowMultiCreatureTargetingVisuals. */
  private showMultiTargetingVisuals() {
    const card = this.card, cs = card?.CombatState, node = this.cardNode;
    if (!card || !cs || !node) return;
    const T = G.TargetType, room = N('Rooms.NCombatRoom').Instance, tt = card.TargetType;
    if (tt === T.AllEnemies || tt === T.RandomEnemy) {
      const hit = [...$.iter(cs.HittableEnemies)];
      if (hit.length === 1) node.SetPreviewTarget(hit[0]);
      node.UpdateVisuals(card.Pile?.Type ?? G.PileType.None, G.CardPreviewMode.MultiCreatureTargeting);
      for (const c of hit) room?.GetCreatureNode(c)?.ShowMultiselectReticle();
    }
    if (tt === T.AllAllies) {
      for (const c of $.iter(cs.PlayerCreatures)) if (c.IsAlive) room?.GetCreatureNode(c)?.ShowMultiselectReticle();
      return;
    }
    if (tt === T.Self) room?.GetCreatureNode(card.Owner.Creature)?.ShowMultiselectReticle();
    else if (tt === T.Osty) room?.GetCreatureNode(card.Owner.Osty)?.ShowMultiselectReticle();
  }
  private tryShowEvokingOrbs() { orbEvoke.type = safe(() => this.card.OrbEvokeType, 0); invalidate(); }
  private hideEvokingOrbs() { orbEvoke.type = 0; invalidate(); }
}
/** NOrbManager.UpdateVisuals(OrbEvokeType) while a card that evokes is being played. */
export const orbEvoke = { type: 0 };
function cannotPlayFtueCheck(card: any) {
  const reason = { v: 0 };
  if (!safe(() => G.SaveManager.Instance.SeenFtue('cannot_play_card_ftue'), true) && !safe(() => card.CanPlay$2(reason, { v: null }), true) && reason.v === G.UnplayableReason.EnergyCostTooHigh) {
    ftueHook.cannotPlay?.();
    G.SaveManager.Instance.MarkFtueAsComplete('cannot_play_card_ftue');
  }
}
/** ui/ftue.tsx shows NCannotPlayCardFtue through this hook. */
export const ftueHook: { cannotPlay?: () => void } = {};
