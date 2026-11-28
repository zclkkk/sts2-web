import { N, G, $ } from '../game';
import { type CardNodeView, NCard } from './card';
import { Web, safe, tween, v2 } from './nodes';
import type { HandView } from './hand';

export const NCardPlayQueue = N('Combat.NCardPlayQueue');

interface QueueItem { card: CardNodeView; action: any; tw: any }
export class PlayQueueView extends Web(NCardPlayQueue) {
  private items: QueueItem[] = [];
  private readonly onEnqueued = (a: any) => this.OnActionEnqueued(a);
  private readonly queue = G.RunManager.Instance.ActionQueueSet;
  constructor(private hand: HandView) {
    super();
    const q = this.queue;
    q.ActionEnqueued = $.dcombine(q.ActionEnqueued, this.onEnqueued);
  }
  IsInsideTree() { return true; }
  detach() {
    const q = this.queue;
    if (q) q.ActionEnqueued = $.dremove(q.ActionEnqueued, this.onEnqueued);
    for (const item of this.items) item.tw?.Kill();
    this.items = [];
  }
  private OnActionEnqueued(action: any) {
    if (!(action instanceof G.PlayCardAction)) return;
    const card = safe(() => action.NetCombatCard.ToCardModelOrNull(), null);
    if (!card || !safe(() => G.LocalContext.IsMe$Player(action.Player), true)) return;
    const holder = this.hand.GetCardHolder(card);
    const node: CardNodeView = holder?.CardNode ?? NCard.Create(card);
    if (node.Model?.Pile?.Type !== G.PileType.Hand) return;
    const item: QueueItem = { card: node, action, tw: null };
    if (node.IsInsideTree()) node.Reparent(this);
    else this.AddChild(node);
    this.MoveChild(node, 0);
    if (holder) this.hand.RemoveCardHolder(holder);
    this.items.push(item);
    this.tweenTo(item, this.items.length - 1);
  }
  GetCardNode(card: any) { return this.items.find((i) => i.card.Model === card)?.card ?? null; }
  RemoveCardFromQueueForExecution(card: any) {
    const i = this.items.findIndex((x) => x.card.Model === card);
    if (i < 0) throw new Error('Executing card has no matching queued card');
    this.removeAt(i);
  }
  RemoveCardFromQueueForCancellation(a: any, forceReturnToHand = false) {
    const i = this.items.findIndex((x) => x.action === a || x.card === a);
    if (i < 0) return;
    const it = this.items[i];
    this.removeAt(i);
    if (it.card.Model?.Pile?.Type === G.PileType.Hand || forceReturnToHand) this.hand.Add(it.card);
    else this.tweenForCancellation(it);
  }
  UpdateCardBeforeExecution(action: any) {
    const it = this.items.find((x) => x.action === action);
    if (!it) return;
    it.card.Model = safe(() => action.NetCombatCard.ToCardModel(), it.card.Model);
    it.card.SetPreviewTarget(action.Target);
    it.card.UpdateVisuals(it.card.Model.Pile?.Type ?? G.PileType.None, 0);
    if (this.hand.GetCardHolder(it.card.Model)) this.hand.Remove(it.card.Model);
  }
  /** NCombatUi.OnCombatEnded / turn end: queued cards return to the hand or fade out. */
  AnimOut() {
    for (const it of this.items) {
      it.tw?.Kill();
      if (it.card.Model?.Pile?.Type === G.PileType.Hand) this.hand.Add(it.card);
      else this.tweenForCancellation(it);
    }
    this.items = [];
  }
  private removeAt(i: number) {
    this.items[i].tw?.Kill();
    this.items.splice(i, 1);
    this.items.forEach((it, j) => this.tweenTo(it, j));
  }
  private tweenForCancellation(it: QueueItem) {
    it.tw?.Kill();
    it.tw = tween().SetParallel(true);
    it.tw.TweenProperty(it.card, 'position:y', 30, 0.5).AsRelative().SetEase(1).SetTrans(7);
    it.tw.TweenProperty(it.card, 'modulate:a', 0, 0.5).SetEase(1).SetTrans(7);
    it.tw.Chain().TweenCallback(() => it.card.QueueFree());
  }
  private tweenTo(it: QueueItem, index: number) {
    const i = index + 1;
    const pos = G.PileTypeExtensions.GetTargetPosition(G.PileType.Play, it.card);
    const target = v2(pos.X - 300 * (i / (i + 2)), pos.Y);
    const s = (1 - i / (i + 1)) * 0.8;
    it.tw?.Kill();
    it.tw = tween().SetParallel(true);
    it.tw.TweenProperty(it.card, 'position', target, 0.35).SetEase(1).SetTrans(7);
    it.tw.TweenProperty(it.card, 'scale', v2(s, s), 0.35).SetEase(1).SetTrans(7);
    it.tw.TweenProperty(it.card, 'modulate:a', 1, 0.35).SetEase(1).SetTrans(7);
  }
}
