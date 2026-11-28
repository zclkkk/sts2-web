import { N, G, $ } from '../game';
import { Web, v2, tween, safe, lerp, k, ContainerNode, pin, white } from './nodes';
import { type CardNodeView, CardHighlight, NCard } from './card';
import { hitbox, handSlot } from './gen/hand-scene.gen';
import { MouseCardPlay } from './card-play';
import { edge, view } from '../view';
import { invalidate } from '../store';
import { targetManager } from './targeting';

export const NPlayerHand = N('Combat.NPlayerHand');
const NHandCardHolder = N('Cards.Holders.NHandCardHolder');

const handPos = (n: number, i: number) => G.HandPosHelper.GetPosition(n, i);
const handAngle = (n: number, i: number) => G.HandPosHelper.GetAngle(n, i);
const handScale = (n: number) => G.HandPosHelper.GetScale(n).X;

const CARD_EVENTS = ['Upgraded', 'KeywordsChanged', 'ReplayCountChanged', 'AfflictionChanged', 'EnergyCostChanged', 'StarCostChanged'];
export class HolderView extends Web(NHandCardHolder) {
  CardNode: CardNodeView | null = null;
  targetPos = v2();
  targetAngle = 0;
  targetScale = v2(1, 1);
  private anim = { pos: false, angle: false, scale: false };
  hitboxEnabled = false;
  /** The Flash TextureRect's alpha and colour (card_flash.png behind the card). */
  flash = { a: 0, color: CardHighlight.playable };
  private flashTw: any = null;
  private hoverTw: any = null;
  indexLabel = 0;
  isHovered = false;
  private isFocused = false;
  constructor(card: CardNodeView, public hand: HandView) {
    super();
    this.SetCard(card);
  }
  get CardModel() { return this.CardNode?.Model ?? null; }
  get Hitbox() { return { Size: v2(hitbox.offset_right - hitbox.offset_left, hitbox.offset_bottom - hitbox.offset_top), IsEnabled: this.hitboxEnabled }; }
  private readonly onFlash = () => this.Flash();
  private unsubscribeCard() {
    const model = this.CardModel;
    if (model) for (const event of CARD_EVENTS) model[event] = $.dremove(model[event], this.onFlash);
  }
  replaceModel(model: any) {
    if (!this.CardNode) return;
    this.unsubscribeCard();
    this.CardNode.Model = model;
    this.subscribeCard(model);
    this.UpdateCard();
  }
  private subscribeCard(model: any) {
    for (const event of CARD_EVENTS) model[event] = $.dcombine(model[event], this.onFlash);
  }
  SetCard(node: CardNodeView) {
    this.unsubscribeCard();
    this.CardNode = node;
    if (!node.$parent) this.AddChild(node);
    else node.Reparent(this);
    node.Position = v2(); // NCardHolder.ConnectSignals
    this.subscribeCard(node.Model);
    if (node.Scale.X !== 1 || node.Scale.Y !== 1) tween().TweenProperty(node, 'scale', v2(1, 1), 0.25);
    this.UpdateCard();
  }
  Clear() {
    const n = this.CardNode;
    if (n) {
      this.unsubscribeCard();
      if (n.$parent === this) this.RemoveChild(n);
    }
    this.CardNode = null;
  }
  private get shouldGlowGold() {
    const m = this.CardModel;
    if (!m) return false;
    // NPlayerHand.SelectModeGoldGlowOverride (CardSelectorPrefs.ShouldGlowGold) replaces the usual rule while selecting
    const override = this.hand.SelectModeGoldGlowOverride;
    if (override) return !!safe(() => override(m), false);
    return m.Owner?.PlayerCombatState?.Phase === G.PlayerTurnPhase.Play && safe(() => m.CanPlay$0(), false) && safe(() => m.ShouldGlowGold, false);
  }
  private get shouldGlowRed() {
    const m = this.CardModel;
    return m?.Owner?.PlayerCombatState?.Phase === G.PlayerTurnPhase.Play && safe(() => m.ShouldGlowRed, false);
  }
  /** NHandCardHolder.UpdateCard: playable cards glow cyan (gold / red when the card asks for it). */
  UpdateCard() {
    const n = this.CardNode;
    if (!n) return;
    n.UpdateVisuals(G.PileType.Hand, 0);
    if (!G.CombatManager.Instance.IsInProgress) return;
    const red = this.shouldGlowRed, gold = this.shouldGlowGold;
    if (safe(() => n.Model.CanPlay$0(), false) || red || gold) {
      n.CardHighlight.AnimShow();
      n.CardHighlight.color = red ? CardHighlight.red : gold ? CardHighlight.gold : CardHighlight.playable;
    } else n.CardHighlight.AnimHide();
  }
  Flash() {
    this.flash.color = this.shouldGlowGold ? CardHighlight.gold : this.shouldGlowRed ? CardHighlight.red : CardHighlight.playable;
    this.flashTw?.Kill();
    this.flashTw = tween();
    this.flashTw.TweenProperty(this.flash, 'a', 0.6, 0.15);
    this.flashTw.TweenProperty(this.flash, 'a', 0, 0.3);
  }
  SetIndexLabel(i: number) { this.indexLabel = i; }
  SetTargetPosition(p: any) { this.targetPos = p; this.anim.pos = true; }
  SetTargetAngle(a: number) { this.targetAngle = a; this.anim.angle = true; }
  SetTargetScale(s: any) { this.targetScale = s; this.anim.scale = true; }
  SetAngleInstantly(a: number) { this.anim.angle = false; this.RotationDegrees = a; }
  SetScaleInstantly(s: any) { this.anim.scale = false; this.Scale = s; }
  /** AnimAngle / AnimScale / AnimPosition: exponential approach with snap thresholds. */
  step(dt: number) {
    if (this.anim.angle) {
      const d = lerp(this.RotationDegrees, this.targetAngle, k(dt, 10));
      this.RotationDegrees = Math.abs(d - this.targetAngle) < 0.1 ? this.targetAngle : d;
      if (this.RotationDegrees === this.targetAngle) this.anim.angle = false;
    }
    if (this.anim.scale) {
      this.Scale = this.Scale.Lerp(this.targetScale, k(dt, 8));
      if (Math.abs(this.targetScale.X - this.Scale.X) < 0.002) { this.Scale = this.targetScale; this.anim.scale = false; }
    }
    if (this.anim.pos) {
      this.Position = this.Position.Lerp(this.targetPos, k(dt, 7));
      if (!this.hitboxEnabled && Math.abs(this.Position.X - this.targetPos.X) < 200) this.hitboxEnabled = true;
      if (this.Position.DistanceSquaredTo(this.targetPos) < 1) { this.Position = this.targetPos; this.anim.pos = false; }
    }
  }
  /** Mouse entered / left the hitbox (NCardHolder.OnFocus / OnUnfocus → NHandCardHolder). */
  focus(on: boolean) {
    if (this.isHovered === on) return;
    this.isHovered = on;
    if (on) this.hand.OnHolderFocused(this);
    else this.hand.OnHolderUnfocused(this);
    if (this.isFocused !== this.isHovered) {
      this.isFocused = this.isHovered;
      this.ZIndex = this.isFocused ? 1 : 0; // NHandCardHolder.DoCardHoverEffects
    }
  }
  BeginDrag() { this.SetAngleInstantly(0); this.SetScaleInstantly(v2(1, 1)); }
  CancelDrag() { this.ZIndex = 0; this.SetAngleInstantly(0); this.SetScaleInstantly(v2(1, 1)); }
  SetDefaultTargets() {
    this.ZIndex = 0;
    const act = this.hand.ActiveHolders, i = act.indexOf(this);
    if (i < 0) return;
    this.SetTargetPosition(handPos(act.length, i));
    this.SetTargetAngle(handAngle(act.length, i));
    this.SetTargetScale(v2(handScale(act.length), handScale(act.length)));
  }
  QueueFree() {
    this.unsubscribeCard();
    this.flashTw?.Kill();
    this.hoverTw?.Kill();
    super.QueueFree();
  }
}

export class HandView extends Web(NPlayerHand) {
  /** player_hand.tscn CardHolderContainer: a point anchored bottom-centre. */
  CardHolderContainer: ContainerNode;
  SelectedHandCardContainer: SelectedContainerView = new SelectedContainerView(this);
  /** NPlayerHand.Mode: Play 1, SimpleSelect 2, UpgradeSelect 3. */
  mode = 1;
  private prefs: any = null;
  private filter: ((c: any) => boolean) | null = null;
  private selectTcs: any = null;
  selected: any[] = [];
  /** the selection UI (backstop, header, confirm button, peek button, upgrade preview) */
  select = { header: '', confirm: false, peekEnabled: false, peeking: false, upgradeCard: null as any, upgradeShown: false, wiggle: 0 };
  private awaiting = new Set<HolderView>();
  FocusedHolder: HolderView | null = null;
  private draggedIndex = -1;
  private lastFocusedIdx = -1;
  private isDisabled = false;
  private enableTw: any = null;
  currentPlay: MouseCardPlay | null = null;
  private stop: () => void;
  constructor() {
    super();
    this.CardHolderContainer = pin(new ContainerNode(0, 0, 'holders'), 'Position',
      () => v2(edge.l + view.w * handSlot.anchor_left, edge.t + view.h * handSlot.anchor_top));
    this.AddChild(this.CardHolderContainer);
    this.AddChild(this.SelectedHandCardContainer);
    this.stop = $.onFrame((dt: number) => {
      if (this.$freed) return false;
      for (const h of this.allHolders()) h.step(dt);
      if (!this.IsInCardSelection) this.updateDisabledState();
    });
  }
  IsInsideTree() { return !this.$freed; }
  get Holders(): HolderView[] { return this.CardHolderContainer.$kids.filter((h: any) => h instanceof HolderView); }
  get ActiveHolders(): HolderView[] { return this.Holders.filter((h) => h.Visible); }
  allHolders(): HolderView[] { return [...this.Holders, ...this.awaiting]; }
  get InCardPlay() { return !!this.currentPlay; }
  get IsInCardSelection() { return this.mode === 2 || this.mode === 3; }
  get SelectModeGoldGlowOverride(): ((c: any) => boolean) | null {
    const f = this.prefs?.ShouldGlowGold;
    return f ? (c: any) => (typeof f === 'function' ? f(c) : f.Invoke?.(c)) : null;
  }
  /** Hand holders, then the selected ones, then those awaiting play (NPlayerHand.GetCardHolder). */
  GetCardHolder(card: any): any {
    return this.Holders.find((h) => h.CardNode?.Model === card) ?? this.SelectedHandCardContainer.Holders.find((h) => h.CardNode?.Model === card)
      ?? [...this.awaiting].find((h) => h.CardNode?.Model === card) ?? null;
  }
  GetCard(card: any) { return this.GetCardHolder(card)?.CardNode ?? null; }
  IsAwaitingPlay(h: HolderView) { return this.awaiting.has(h); }
  Add(card: CardNodeView, index = -1) {
    const existing = this.allHolders().find(h => h.CardModel === card.Model);
    if (existing) {
      if (existing.CardNode !== card) card.QueueFree();
      return existing;
    }
    const g = card.GlobalPosition;
    const h = new HolderView(card, this);
    this.AddCardHolder(h, index);
    h.GlobalPosition = g;
    if (this.IsInCardSelection) this.UpdateSelectModeCardVisibility();
    else this.RefreshLayout();
    return h;
  }
  Remove(card: any) {
    const h = this.GetCardHolder(card);
    if (!h) throw new Error(`No holder for card ${card?.Id?.Entry}`);
    if (this.currentPlay && card === this.currentPlay.holder.CardModel) this.currentPlay.CancelPlayCard();
    this.RemoveCardHolder(h);
  }
  private AddCardHolder(h: HolderView, index: number) {
    this.CardHolderContainer.AddChild(h);
    if (index >= 0) this.CardHolderContainer.MoveChild(h, index);
    this.RefreshLayout();
  }
  RemoveCardHolder(h: any) {
    this.awaiting.delete(h);
    if (this.currentPlay && this.currentPlay.holder === h) this.currentPlay.CancelPlayCard();
    if (this.FocusedHolder === h) this.FocusedHolder = null;
    h.Clear();
    h.$parent?.RemoveChild(h);
    h.QueueFree();
    this.RefreshLayout();
  }
  OnHolderFocused(h: HolderView) {
    this.FocusedHolder = h;
    this.lastFocusedIdx = h.GetIndex();
    safe(() => G.RunManager.Instance.HoveredModelTracker.OnLocalCardHovered(h.CardModel), null);
    this.RefreshLayout();
  }
  OnHolderUnfocused(h: HolderView) {
    if (this.FocusedHolder === h) this.FocusedHolder = null;
    safe(() => G.RunManager.Instance.HoveredModelTracker.OnLocalCardUnhovered(), null);
    this.RefreshLayout();
  }
  TryCancelCardPlay(card: any) {
    const h = this.GetCardHolder(card);
    if (!h || !this.awaiting.has(h)) return;
    this.ReturnHolderToHand(h);
    h.UpdateCard();
    if (this.currentPlay && this.currentPlay.holder === h) this.currentPlay.CancelPlayCard();
    else this.RefreshLayout();
  }
  CancelAllCardPlay() {
    this.currentPlay?.CancelPlayCard();
    for (const h of [...this.awaiting]) this.ReturnHolderToHand(h);
  }
  private handInsertIndex(card: any) {
    return G.HandLayoutHelper.GetInsertIndex(G.CardModel, card.Owner.PlayerCombatState.Hand.Cards, this.Holders.map(h => h.CardModel), card);
  }
  private ReturnHolderToHand(h: HolderView) {
    if (!this.awaiting.has(h)) return;
    this.awaiting.delete(h);
    h.Reparent(this.CardHolderContainer);
    const i = this.handInsertIndex(h.CardModel);
    if (i >= 0) this.CardHolderContainer.MoveChild(h, i);
    h.SetDefaultTargets();
  }
  /** NPlayerHand.RefreshLayout. */
  RefreshLayout() {
    const act = this.ActiveHolders, n = act.length;
    if (n <= 0) return;
    const s = handScale(n);
    const f = this.FocusedHolder ? act.indexOf(this.FocusedHolder) : -1;
    for (let i = 0; i < n; i++) {
      let p = handPos(n, i);
      if (f > -1) p = v2(p.X - Math.sign(f - i) * lerp(100, 0, Math.min(1, Math.abs(f - i) / 4)), p.Y);
      const h = act[i];
      if (f === i) {
        h.SetAngleInstantly(0);
        h.SetScaleInstantly(v2(1, 1));
        let y = -h.Hitbox.Size.Y * 0.5 + 2;
        if (this.isDisabled) y -= 100;
        p = v2(p.X, y);
        h.Position = v2(h.Position.X, y);
        h.SetTargetPosition(p);
      } else {
        h.SetTargetPosition(p);
        h.SetTargetScale(v2(s, s));
        h.SetTargetAngle(handAngle(n, i));
      }
      h.SetIndexLabel(this.draggedIndex >= 0 && i >= this.draggedIndex ? i + 2 : i + 1);
    }
    invalidate();
  }
  get dragging() { return this.draggedIndex >= 0; }
  /** NPlayerHand.FlashPlayableHolders (hovering End Turn with cards still playable). */
  FlashPlayableHolders() { for (const h of this.Holders) if (h.CardNode && safe(() => h.CardNode!.Model.CanPlay$0(), false)) h.Flash(); }
  /** Called by CombatStateTracker.CombatStateChanged (NPlayerHand.OnCombatStateChanged). */
  OnCombatStateChanged() {
    if (this.IsInCardSelection && this.filter) {
      if (this.select.upgradeCard && !this.filter(this.select.upgradeCard)) {
        this.returnUpgradeCard();
        this.select.upgradeShown = false;
      }
      for (const holder of this.SelectedHandCardContainer.Holders) {
        if (holder.CardModel && !this.filter(holder.CardModel)) this.SelectedHandCardContainer.DeselectHolder(holder);
      }
      this.UpdateSelectModeCardVisibility();
      if (!this.selected.length && !this.Holders.some(h => h.CardModel && this.filter!(h.CardModel))) this.selectTcs?.TrySetResult([]);
      else this.RefreshSelectModeConfirmButton();
    }
    for (const h of this.SelectedHandCardContainer.Holders) h.CardNode?.UpdateVisuals(G.PileType.Hand, 0);
    for (const h of this.allHolders()) h.UpdateCard();
  }
  /** UpdateHandDisabledState → AnimDisable / AnimEnable: the hand drops 100 px and greys out while actions are disabled. */
  private updateDisabledState() {
    const cm = G.CombatManager.Instance;
    let off = !!cm.PlayerActionsDisabled;
    const me = safe(() => G.LocalContext.GetMe$IPlayerCollection(G.RunManager.Instance.State), null);
    if (!off && safe(() => cm.PlayersTakingExtraTurn.Count > 0 && me && !cm.PlayersTakingExtraTurn.Contains(me), false)) off = true;
    if (off && me && cm.DebugOnlyGetState()?.CurrentSide !== G.CombatSide.Enemy &&
        !G.RunManager.Instance.ActionQueueSet.AreAnyPlayerDrivenActionsBeingExecuted(true)) return;
    if (off !== this.isDisabled) this.animDisabled(off);
  }
  /** NPlayerHand.AnimOut (combat ended): selection cancelled, the hand sinks to (0, 500) over 0.8 s Back In. */
  AnimOut() {
    this.CancelAllCardPlay();
    // CancelHandSelectionIfNecessary
    if (this.IsInCardSelection && this.selectTcs) { this.selectTcs.TrySetCanceled(); this.AfterCardsSelected(null); }
    this.enableTw?.Kill();
    this.enableTw = tween();
    this.enableTw.TweenProperty(this, 'position', v2(0, 500), 0.8).SetEase(0).SetTrans(10);
  }
  /** AnimDisable / AnimEnable. */
  private animDisabled(off: boolean) {
    this.isDisabled = off;
    this.enableTw?.Kill();
    this.enableTw = tween().SetParallel(true);
    this.enableTw.TweenProperty(this, 'position', off ? v2(0, 100) : v2(0, 0), 0.2).SetEase(1).SetTrans(7);
    this.enableTw.TweenProperty(this, 'modulate', off ? new $.Color(0.5, 0.5, 0.5, 1) : white(), 0.2).SetEase(1).SetTrans(7);
    if (off) this.CancelAllCardPlay();
  }
  /** OnHolderPressed: while peeking the peek button wiggles; Mode.Play → StartCardPlay; the selection modes pick the card. */
  press(h: HolderView, touch = false) {
    if (this.select.peeking) { this.select.wiggle++; invalidate(); return; }
    if (!h.CardNode || !G.CombatManager.Instance.IsInProgress || N('Screens.Overlays.NOverlayStack').Instance.ScreenCount > 0) return;
    if (this.IsInCardSelection) {
      if (this.mode === 2) this.SelectCardInSimpleMode(h); else this.SelectCardInUpgradeMode(h);
      return;
    }
    if (this.currentPlay || !this.cardActionsAllowed()) return;
    this.StartCardPlay(h, false, touch);
  }
  /**
   * NPlayerHand._UnhandledInput selectCard1–10: the dragged card keeps its number; in play mode a card already being
   * played is cancelled for the new one; while peeking a selection ignores the keys.
   */
  selectCardShortcut(i: number) {
    if (G.CombatManager.Instance.IsOverOrEnding) return;
    const list: (HolderView | null)[] = [...this.ActiveHolders];
    if (this.dragging) list.splice(this.draggedIndex, 0, null);
    const h = list[i];
    if (this.draggedIndex === i) { this.currentPlay?.CancelPlayCard(); return; }
    if (!h) return;
    if (targetManager.IsInSelection) targetManager.CancelTargeting();
    if (this.mode === 1) {
      if (!this.cardActionsAllowed()) return;
      this.currentPlay?.CancelPlayCard();
      this.StartCardPlay(h, true);
    } else if (!this.select.peeking) {
      if (this.mode === 2) this.SelectCardInSimpleMode(h); else this.SelectCardInUpgradeMode(h);
    }
  }
  private StartCardPlay(h: HolderView, viaShortcut: boolean, touch = false) {
    this.draggedIndex = h.GetIndex();
    this.awaiting.add(h);
    h.Reparent(this);
    h.BeginDrag();
    this.currentPlay = new MouseCardPlay(h, this, viaShortcut, touch);
    safe(() => G.RunManager.Instance.HoveredModelTracker.OnLocalCardSelected(h.CardNode!.Model), null);
    this.currentPlay.Start();
    this.RefreshLayout();
    h.SetIndexLabel(this.draggedIndex + 1);
  }
  private cardActionsAllowed() {
    const cm = G.CombatManager.Instance;
    if (safe(() => cm.PlayersTakingExtraTurn.Count > 0, false)) {
      const me = safe(() => G.LocalContext.GetMe$IPlayerCollection(G.RunManager.Instance.State), null);
      if (!me || !cm.PlayersTakingExtraTurn.Contains(me)) return false;
    }
    return !cm.PlayerActionsDisabled && !this.select.peeking;
  }
  cardPlayFinished(h: HolderView, success: boolean) {
    safe(() => G.RunManager.Instance.HoveredModelTracker.OnLocalCardDeselected(), null);
    this.currentPlay = null;
    if (!success) this.ReturnHolderToHand(h);
    this.draggedIndex = -1;
    this.RefreshLayout();
  }
  QueueFree() {
    this.CancelAllCardPlay();
    this.stop();
    super.QueueFree();
    // NPlayerHand exits with an empty hand selection. Pile screens have their own cancellation contract.
    this.selectTcs?.TrySetResult([]);
  }

  // ---------------------------------------------------------------- selection (NPlayerHand.SelectCards)
  SelectCards(prefs: any, filter: ((c: any) => boolean) | null, source: any, mode: number) {
    this.CancelAllCardPlay();
    const wasDisabled = this.isDisabled;
    if (wasDisabled) this.animDisabled(false);
    this.mode = mode;
    this.filter = filter;
    this.prefs = prefs;
    this.select.header = '[center]' + safe(() => prefs.Prompt.GetFormattedText(), '') + '[/center]';
    this.select.peekEnabled = true;
    this.select.peeking = false;
    this.UpdateSelectModeCardVisibility();
    this.RefreshSelectModeConfirmButton();
    const tcs = (this.selectTcs = new $.TaskCompletionSource());
    const hand = this;
    return $.async(function* (): Generator<any, any, any> {
      const result = yield tcs.Task;
      if (!hand.IsInsideTree()) return result;
      hand.AfterCardsSelected(source);
      if (wasDisabled) hand.animDisabled(true);
      return result;
    }, this);
  }
  private UpdateSelectModeCardVisibility() {
    const peeking = this.select.peeking;
    for (const h of this.Holders) {
      const n = h.CardNode;
      if (!n) continue;
      h.Visible = peeking ? true : this.filter ? !!safe(() => this.filter!(n.Model), true) : true;
      n.pretend = !peeking && !!safe(() => this.prefs.PretendCardsCanBePlayed, false);
      n.unpowered = !peeking && !!safe(() => this.prefs.UnpoweredPreviews, false);
      h.UpdateCard();
    }
    this.RefreshLayout();
  }
  private RefreshSelectModeConfirmButton() {
    const n = this.selected.length;
    this.select.confirm = !!this.prefs && n >= this.prefs.MinSelect && n <= this.prefs.MaxSelect;
    invalidate();
  }
  /** The confirm button (NConfirmButton → OnSelectModeConfirmButtonPressed). */
  confirmSelection() { if (this.select.confirm) this.selectTcs?.TrySetResult([...this.selected]); }
  private SelectCardInSimpleMode(h: HolderView) {
    if (this.selected.length >= this.prefs.MaxSelect) this.SelectedHandCardContainer.DeselectCard(this.selected[this.selected.length - 1]);
    this.selected.push(h.CardNode!.Model);
    this.SelectedHandCardContainer.Add(h);
    this.RemoveCardHolder(h);
    this.RefreshSelectModeConfirmButton();
  }
  private SelectCardInUpgradeMode(h: HolderView) {
    const model = h.CardNode!.Model;
    if (this.selected.length) this.returnUpgradeCard();
    this.selected.push(model);
    this.select.upgradeShown = true;
    this.select.upgradeCard = model;
    this.RemoveCardHolder(h);
    this.RefreshSelectModeConfirmButton();
  }
  /** NUpgradePreview.ReturnCard (clicking the chosen card): a fresh card node flies back into the hand. */
  returnUpgradeCard() {
    const model = this.select.upgradeCard;
    if (!model) return;
    const n = NCard.Create(model) as CardNodeView;
    n.GlobalPosition = UPGRADE_BEFORE;
    this.DeselectCard(n);
    this.select.upgradeCard = null;
    invalidate();
  }
  /** NPlayerHand.DeselectCard: back into the hand at the card's index in the hand pile. */
  DeselectCard(card: CardNodeView) {
    const h = this.Add(card, this.handInsertIndex(card.Model));
    h.Visible = true;
    this.selected = this.selected.filter((c) => c !== card.Model);
    this.RefreshSelectModeConfirmButton();
  }
  togglePeek() {
    if (!this.select.peekEnabled) return;
    this.select.peeking = !this.select.peeking;
    this.SelectedHandCardContainer.Visible = !this.select.peeking;
    this.UpdateSelectModeCardVisibility();
    this.$parent?.OnPeekButtonToggled?.(this.select.peeking, this.Position);
  }
  private AfterCardsSelected(source: any) {
    this.selected = [];
    for (const h of this.Holders) {
      h.Visible = true;
      if (h.CardNode) { h.CardNode.pretend = false; h.CardNode.unpowered = false; }
      h.UpdateCard();
    }
    this.RefreshLayout();
    Object.assign(this.select, { confirm: false, upgradeShown: false, header: '', peekEnabled: false, peeking: false });
    this.SelectedHandCardContainer.Visible = true;
    this.prefs = null;
    this.filter = null;
    this.mode = 1;
    this.selectTcs = null;
    // the picks stay in their slots until the source finishes (its discard / exhaust takes them from there)
    const finished = () => {
      if (source) source.ExecutionFinished = $.dremove(source.ExecutionFinished, finished);
      for (const sh of [...this.SelectedHandCardContainer.Holders]) {
        const card = sh.CardNode;
        sh.Clear();
        sh.QueueFree();
        if (card) this.Add(card);
      }
      if (this.select.upgradeCard) {
        const n = NCard.Create(this.select.upgradeCard) as CardNodeView;
        n.GlobalPosition = UPGRADE_BEFORE;
        this.Add(n);
        this.select.upgradeCard = null;
      }
      invalidate();
    };
    if (source && 'ExecutionFinished' in source) source.ExecutionFinished = $.dcombine(source.ExecutionFinished, finished);
    else finished();
    invalidate();
  }
}

/** NUpgradePreview "Before" card centre (preview at (960, 490), scale 0.9; holder at x −280 offset (3, −4)). */
export const UPGRADE_BEFORE = v2(960 + (-280 + 3) * 0.9, 490 - 4 * 0.9);
export const UPGRADE_AFTER = v2(960 + (280 + 3) * 0.9, 490 - 4 * 0.9);
const NSelectedHandCardHolder = N('Cards.Holders.NSelectedHandCardHolder');
/** NSelectedHandCardHolder: a picked card at 0.8 (1.0 while hovered); clicking it puts it back. */
export class SelectedHolderView extends Web(NSelectedHandCardHolder) {
  CardNode: CardNodeView | null = null;
  private tw: any = null;
  constructor(public container: SelectedContainerView) { super(); this.Scale = v2(0.8, 0.8); }
  get CardModel() { return this.CardNode?.Model ?? null; }
  SetCard(node: CardNodeView) {
    this.CardNode = node;
    if (!node.$parent) this.AddChild(node);
    else node.Reparent(this);
  }
  Clear() {
    if (this.CardNode?.$parent === this) this.RemoveChild(this.CardNode);
    this.CardNode = null;
  }
  focus(on: boolean) {
    this.tw?.Kill();
    if (on) { this.Scale = v2(1, 1); return; }
    this.tw = tween();
    this.tw.TweenProperty(this, 'scale', v2(0.8, 0.8), 0.5).SetEase(1).SetTrans(5);
  }
}
/** NSelectedHandCardContainer: the picks in a centred row 300 apart; the row shrinks and rises as it fills. */
export class SelectedContainerView extends ContainerNode {
  private tw: any = null;
  constructor(private hand: HandView) { super(960, 488, 'selected'); }
  get Holders(): SelectedHolderView[] { return this.$kids.filter((k: any) => k instanceof SelectedHolderView); }
  Add(orig: HolderView) {
    const card = orig.CardNode!;
    const g = card.GlobalPosition;
    const h = new SelectedHolderView(this);
    this.AddChild(h);
    h.SetCard(card);
    this.RefreshHolderPositions();
    card.GlobalPosition = g;
    card.Rotation = 0;
    tween().TweenProperty(card, 'position', v2(0, 0), 0.15).SetEase(1).SetTrans(7);
    return h;
  }
  RefreshHolderPositions() {
    const hs = this.Holders;
    let x = (-300 * (hs.length - 1)) / 2;
    for (const h of hs) { h.Position = v2(x, 0); x += 300; }
  }
  /** Clicking a picked card (DeselectHolder). */
  DeselectHolder(h: SelectedHolderView) {
    const card = h.CardNode;
    if (card) this.hand.DeselectCard(card);
    h.QueueFree();
    this.RefreshHolderPositions();
  }
  DeselectCard(model: any) { const h = this.Holders.find((x) => x.CardModel === model); if (h) this.DeselectHolder(h); }
  $childEntered() { this.resize(this.Holders.length); }
  $childExited() { this.resize(this.Holders.length); this.RefreshHolderPositions(); }
  /** UpdateSelectedCardContainer: ≤ 3 cards at y 540 scale 1, 4–6 at 465 × 0.8, more at 390 × 0.55 (0.5 s quad in-out). */
  private resize(n: number) {
    const [y, s] = n <= 3 ? [540, 1] : n <= 6 ? [465, 0.8] : [390, 0.55];
    this.tw?.Kill();
    this.tw = tween().SetParallel(true);
    this.tw.TweenProperty(this, 'position', v2(960, y), 0.5).SetEase(2).SetTrans(4);
    this.tw.TweenProperty(this, 'scale', v2(s, s), 0.5).SetEase(2).SetTrans(4);
  }
}
