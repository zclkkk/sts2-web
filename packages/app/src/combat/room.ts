import { N, G, $ } from '../game';
import { NCard, CardNodeView } from './card';
import { v2, Web, PreviewRow, ContainerNode, tween, PreviewMessy, pin, PreviewGrid } from './nodes';
import { anchored, view, edge } from '../view';
import { HandView, NPlayerHand } from './hand';
import { PlayQueueView, NCardPlayQueue } from './queue';
import { invalidate, animateAcquired } from '../store';
import { targetManager } from './targeting';

const NCombatUi = N('Combat.NCombatUi');
/** NCard.FindOnTable: hand holders, then the play queue, then the play container. */
NCard.FindOnTable = (card: any, overridePile?: any) => {
  if (!card || G.TestMode.IsOn || !G.CombatManager.Instance.IsInProgress) return null;
  const ui = N('Rooms.NCombatRoom').Instance?.Ui;
  if (!(ui instanceof CombatUiView)) return null;
  // Pile changes update the model before animating its node out of the old pile.
  const t = overridePile ?? card.Pile?.Type;
  if (t === G.PileType.Hand) return ui.Hand.GetCard(card) ?? ui.PlayQueue.GetCardNode(card) ?? ui.GetCardFromPlayContainer(card);
  if (t === G.PileType.Play) return ui.GetCardFromPlayContainer(card);
  return null;
};

/** combat_piles_container.tscn button rects (x, y, w, h) and the corner each is anchored to. */
const PILE_RECTS = { draw: [15, 985, 80, 80, 'lb'], discard: [1826, 985, 80, 80, 'rb'], exhaust: [1830, 800, 80, 80, 'rb'] } as const;
const pileButton = (r: readonly [number, number, number, number, string]) => ({ get GlobalPosition() { return v2(...anchored(r[0], r[1], r[4])); }, Size: v2(r[2], r[3]) });
export class CombatUiView extends Web(NCombatUi) {
  DrawPile = pileButton(PILE_RECTS.draw);
  DiscardPile = pileButton(PILE_RECTS.discard);
  ExhaustPile = pileButton(PILE_RECTS.exhaust);
  CardPreviewContainer = new PreviewRow(0, 0, 'preview');
  MessyCardPreviewContainer = messy();
  readonly Hand: HandView;
  readonly PlayQueue: PlayQueueView;
  PlayContainer = new ContainerNode(0, 0, 'play');
  constructor() {
    super();
    this.Hand = new HandView();
    this.PlayQueue = new PlayQueueView(this.Hand);
    NPlayerHand.Instance = this.Hand;
    NCardPlayQueue.Instance = this.PlayQueue;
    for (const c of [this.CardPreviewContainer, this.MessyCardPreviewContainer, this.Hand, this.PlayQueue, this.PlayContainer]) this.AddChild(c);
  }
  private readonly lifetime = new $.CancellationTokenSource();
  async ProceedWithoutRewards() {
    await G.Cmd.Wait$3(1, this.lifetime.Token);
    this.lifetime.Token.ThrowIfCancellationRequested();
    await G.RunManager.Instance.ProceedFromTerminalRewardsScreenAsync();
  }
  IsInsideTree() { return !this.$freed; }
  get PlayContainerCards(): CardNodeView[] { return this.PlayContainer.$kids.filter((c: any) => c instanceof CardNodeView); }
  GetCardFromPlayContainer(card: any) { return this.PlayContainerCards.find((n) => n.Model === card) ?? null; }
  AddToPlayContainer(card: any) {
    card.$parent?.RemoveChild(card);
    this.PlayContainer.AddChild(card);
  }
  onCombatEnded() {
    this.Hand.AnimOut();
    this.PlayQueue.AnimOut();
    // NCombatUi.PostCombatCleanUp fades the card still resolving the killing blow.
    tween().TweenProperty(this.PlayContainer, 'modulate', new $.Color(1, 1, 1, 0), .25);
  }
  private peekTw: any = null;
  private peekFrom = new Map<CardNodeView, { p: any; s: any }>();
  /**
   * OnPeekButtonToggled: peeking hides the play queue and sends the cards being played to the peek button's
   * CurrentCardMarker ((64, −105) from the button at (100, 476) from the hand's left edge) at half their scale; un-peeking brings them back.
   */
  OnPeekButtonToggled(peeking: boolean, handPos: any) {
    if (this.peekTw) { this.peekTw.Pause(); this.peekTw.CustomStep(0.25); this.peekTw.Kill(); this.peekTw = null; }
    this.PlayQueue.Visible = !peeking;
    for (const c of this.PlayContainerCards) {
      let pos: any, s: any;
      if (peeking) {
        this.peekFrom.set(c, { p: c.Position, s: c.Scale });
        pos = v2(handPos.X + 164 - view.ox, handPos.Y + 371);
        s = v2(c.Scale.X * 0.5, c.Scale.Y * 0.5);
      } else {
        const o = this.peekFrom.get(c);
        pos = o?.p ?? v2(960, 540);
        s = o?.s ?? v2(1, 1);
      }
      this.peekTw ??= tween();
      this.peekTw.TweenProperty(c, peeking ? 'global_position' : 'position', pos, 0.25).SetEase(1).SetTrans(7);
      this.peekTw.Parallel().TweenProperty(c, 'scale', s, 0.25).SetEase(1).SetTrans(7);
    }
    if (!peeking) this.peekFrom.clear();
    invalidate();
  }
  /** The combat room is going away: free every node and drop the play-queue subscription. */
  destroy() {
    this.lifetime.Cancel();
    this.PlayQueue.detach();
    if (NCardPlayQueue.Instance === this.PlayQueue) NCardPlayQueue.Instance = null;
    if (NPlayerHand.Instance === this.Hand) NPlayerHand.Instance = null;
    targetManager.CancelTargeting();
    this.QueueFree();
  }
}
/** combat_ui.tscn / run.tscn MessyCardPreviewContainer: offsets 263, 196, −302, −122. */
function messy() {
  const m = new PreviewMessy(0, 0, 'messy');
  pin(m, 'Position', () => v2(edge.l + 263, edge.t + 196));
  return pin(m, 'Size', () => v2(view.w - 263 - 302, view.h - 196 - 122));
}

const NGlobalUi = $.ext('MegaCrit.Sts2.Core.Nodes.CommonUi.NGlobalUi');
const NTopBar = $.ext('MegaCrit.Sts2.Core.Nodes.CommonUi.NTopBar');
/** A DOM element's rect in viewport coordinates (the top bar is drawn by ui/run.tsx). */
function domRect(sel: string) {
  const el = document.querySelector(sel), st = document.querySelector('.stage-root');
  if (!el || !st) return { GlobalPosition: v2(1830, 0), Size: v2(80, 80) };
  const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(), k = 1920 / sr.width;
  return { GlobalPosition: v2((r.left - sr.left) * k, (r.top - sr.top) * k), Size: v2(r.width * k, r.height * k) };
}
/** NTopBarButton: persistent input state, with live geometry for card-flight targets. */
class TopBarButtonView {
  IsEnabled = true;
  constructor(private selector: string) {}
  get GlobalPosition() { return domRect(this.selector).GlobalPosition; }
  get Size() { return domRect(this.selector).Size; }
  Enable() { this.IsEnabled = true; invalidate(); }
  Disable() { this.IsEnabled = false; invalidate(); }
}
export class TopBarView extends Web(NTopBar) {
  TrailContainer = new ContainerNode(0, 0, 'trail');
  PotionContainer = Object.assign($.dummy(N('Potions.NPotionContainer')), { AnimatePotion: (p: any, start?: any) => animateAcquired(p, start) });
  Map = new TopBarButtonView('.tb-map');
  BlitzMap: { destination: any; TravelToMapCoord(coord: any): Promise<void> } | null = null;
  Deck = new TopBarButtonView('.tb-deck');
  constructor() { super(); this.AddChild(this.TrailContainer); }
  IsInsideTree() { return true; }
}
export class GlobalUiView extends Web(NGlobalUi) {
  TopBar = new TopBarView();
  RelicInventory = Object.assign($.dummy(N('Relics.NRelicInventory')), { AnimateRelic: (r: any, start?: any, scale?: any) => animateAcquired(r, start, scale) });
  get MapScreen() { return $.ext('MegaCrit.Sts2.Core.Nodes.Screens.Map.NMapScreen').Instance; }
  AboveTopBarVfxContainer = new ContainerNode(0, 0, 'above-top-bar');
  CardPreviewContainer = new PreviewRow(0, 0, 'preview');
  GridCardPreviewContainer = new PreviewGrid(0, 0, 'grid');
  /** run.tscn EventCardPreviewContainer: the viewport less 931 px on the right. */
  EventCardPreviewContainer = pin(pin(new PreviewGrid(0, 0, 'event'), 'Position', () => v2(edge.l, edge.t)), 'Size', () => v2(view.w - 931, view.h));
  MessyCardPreviewContainer = messy();
  constructor() {
    super();
    for (const c of [this.TopBar, this.CardPreviewContainer, this.GridCardPreviewContainer, this.EventCardPreviewContainer, this.MessyCardPreviewContainer, this.AboveTopBarVfxContainer]) this.AddChild(c);
  }
  IsInsideTree() { return true; }
  /** NGlobalUi.Initialize(runState): the map screen subscribes to the run's map changes. */
  Initialize(runState: any) { this.MapScreen?.Initialize?.(runState); }
  /** NGlobalUi.ReparentCard: into the top bar's trail container, keeping its place on screen. */
  ReparentCard(card: any) {
    const g = card.GlobalPosition;
    card.$parent?.RemoveChild(card);
    this.TopBar.TrailContainer.AddChild(card);
    card.GlobalPosition = g;
  }
}

/** Per-combat-room web UI: NCombatRoom.Ui and CombatVfxContainer (flying cards pass under the combat UI). */
export function createCombatNodes() {
  return { ui: new CombatUiView(), vfx: new ContainerNode(0, 0, 'vfx') };
}
