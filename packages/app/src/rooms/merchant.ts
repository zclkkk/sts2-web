import * as audio from '../audio';
import { G, $, list, N } from '../game';
import { invalidate, ui } from '../store';
import { playSpriteVfx } from '../render/scene';
import { safeGet, play, EZ, TR, SceneSubscriptions, canceled } from '../bridge/support';
import { targetManager } from '../combat/targeting';
import { ContainerNode } from '../combat/nodes';
import { seenFtue, showFtue } from '../ui/ftue';
import { holderFor } from '../bridge/card-holder';
import { logicalRect } from '../ui/tooltip';
import { view } from '../view';

const NRun = N('NRun');
const NStandardMerchantRoom = N('Rooms.NStandardMerchantRoom');
const NMapScreen = N('Screens.Map.NMapScreen');
const NGame = N('NGame');
const NBlitzMerchantRoom = N('Rooms.NBlitzMerchantRoom');

/** NMerchantSlot purchase: card removal has its own (cancelable) overload, which C# picks for that entry type. */
export async function purchase(entry: any, inventory: any) {
  const merchant = G.RunManager.Instance.MerchantSynchronizer;
  if (merchant.GetLocalInventory() === inventory) await merchant.PurchaseLocalEntry(entry);
  else if (inventory.TryBeginPurchase()) {
    try { await entry.OnTryPurchaseUnsynchronized(inventory, false); }
    finally { inventory.EndPurchase(); }
  }
  invalidate();
}
/**
 * A merchant room's SceneContainer as the rule layer reaches it through MerchantButton.GetParent(): a scene instance
 * added here (FoulPotion.ShowPotionVfx's vfx_slime_impact; PackedScene.Instantiate stamps its SceneFilePath) plays in
 * `layer` (the top of the room's backdrop) once its GlobalPosition is set. Speech bubbles show themselves (`bubbles`).
 */
class SceneContainerView extends ContainerNode {
  layer: any = null;
  AddChild(child: any) {
    const path = child?.SceneFilePath;
    if (!path) return super.AddChild(child);
    let at = new $.Vector2(0, 0);
    Object.defineProperty(child, 'GlobalPosition', { configurable: true, get: () => at, set: (v: any) => { at = v; if (this.layer && !this.layer.destroyed) void playSpriteVfx(this.layer, path, v.X, v.Y); } });
  }
}
/**
 * NMerchantButton (ui/shop.tsx MerchantButton is its hit rect; the reticle is drawn in the backdrop): hovering puts
 * the merchant in his "outline" skin — or, while a TargetedNoCreature potion (the Foul Potion) is aimed, makes him the
 * target with the selection reticle; a release opens the inventory (a dead player gets a PlayerDeadLines line
 * instead). The rule layer never type-tests it, so it needs no NMerchantButton stub base.
 */
export class MerchantButtonView {
  shown = true;
  /** MerchantSelectionReticle (drawn in the backdrop, under the merchant). */
  reticle: { OnSelect(): void; OnDeselect(): void } | null = null;
  IsEnabled = true;
  Disable() { this.IsEnabled = false; invalidate(); }
  Enable() { this.IsEnabled = true; invalidate(); }
  IsLocalPlayerDead = false;
  PlayerDeadLines: any = [];
  /** MerchantVisual's skeleton (ui/shop.tsx hands it over once built). */
  spine: any = null;
  private focusedWhileTargeting = false;
  constructor(public rect: number[], public scene: SceneContainerView, private opened: () => void) {}
  get GlobalPosition() { return new $.Vector2(this.rect[0], this.rect[1]); }
  get Size() { return new $.Vector2(this.rect[2], this.rect[3]); }
  GetParent() { return this.scene; }
  Hide() { this.shown = false; invalidate(); }
  private skin(name: string) { safeGet(() => { const sk = this.spine?.skeleton; sk?.setSkinByName(name); sk?.setSlotsToSetupPose(); }, undefined); }
  /** NButton.OnFocus (hover sound) → RefreshFocus. */
  OnFocus() { audio.playOneShot('event:/sfx/ui/clicks/ui_hover'); this.RefreshFocus(); }
  OnUnfocus() {
    this.reticle?.OnDeselect();
    if (this.focusedWhileTargeting) targetManager.OnNodeUnhovered(this);
    else this.skin('default');
    this.focusedWhileTargeting = false;
    invalidate();
  }
  OnPress() { audio.playOneShot('event:/sfx/ui/clicks/ui_click'); }
  OnRelease() {
    if (!this.IsEnabled) return;
    if (this.focusedWhileTargeting) {
      this.reticle?.OnDeselect();
      this.focusedWhileTargeting = false;
      this.RefreshFocus();
    } else if (this.IsLocalPlayerDead) {
      const l = G.Rng.Chaotic.NextItem(G.LocString, list(this.PlayerDeadLines));
      if (l) this.PlayDialogue(l);
    } else this.opened();
  }
  RefreshFocus() {
    if (targetManager.IsInSelection && targetManager.AllowedToTargetNode(this)) {
      targetManager.OnNodeHovered(this);
      this.reticle?.OnSelect();
      this.focusedWhileTargeting = true;
    } else {
      this.skin('outline');
      this.focusedWhileTargeting = false;
    }
    invalidate();
  }
  /** A bubble (DialogueSide.Right, VfxColor.Blue) at GlobalPosition + Left · Size.X, added to the SceneContainer. */
  PlayDialogue(line: any, duration = 2) {
    const b = N('Vfx.NSpeechBubbleVfx').Create(line.GetFormattedText(), 2 /* Right */, new $.Vector2(this.rect[0] - this.rect[2], this.rect[1]), duration, 2 /* Blue */);
    if (b) G.GodotTreeExtensions.AddChildSafely(this.GetParent(), b);
    return b;
  }
}

/**
 * NMerchantInventory and what its rooms share (NMerchantRoom and the Fake Merchant's NFakeMerchant; ui/shop.tsx draws
 * them): the rug starts rolled up; the merchant opens it (proceed and the merchant are disabled while it is open, the
 * back button closes it and proceed then pulses). Slots react to their entry's events: a failed purchase wiggles the
 * slot, a bought card flies to the deck, the merchant's hand points at the slot, and the rug dialogue says a line.
 */
const merchantShop = (Base: any) => class extends Base {
  kind = 'shop';
  pulse = false;
  blocked = false;
  fx = { BackstopA: 0, RugY: -1000 };
  /** NMerchantDialogue: the line, its x (random in 450–1450) and a counter restarting the tween. */
  line = { text: '', x: 1410, gen: 0 };
  /** NMerchantHand: where it heads (slot − 50) and when it goes home (StopPointing's linger). */
  hand = { tx: 234, ty: -54, home: 0 };
  /** NMerchantSlot.OnPurchaseFailed: entry → wiggle counter. */
  wiggles = new Map<any, number>();
  removalUsed = false;
  /** The card each card slot shows (the entry forgets it on purchase; the slot's node flies to the deck). */
  shown = new Map<any, any>();
  /** NMerchantRelic._relic / NMerchantPotion._potion: the model the slot showed before the purchase. */
  bought = new Map<any, any>();
  slotEls = new Map<any, Element>();
  paint?: () => void;
  Inventory: any;
  MerchantButton!: MerchantButtonView;
  /** The MerchantInventory and MerchantDialogueSet (NMerchantInventory.Initialize). */
  inv: any = null;
  dialogue: any = null;
  /** The inventory scene: slot origins, rug image, hand skeleton, relic icon size (NRelic.IconSize.Large). */
  slots: ShopSlots = SHOP_SLOTS;
  rug = 'images/rooms/merchant_room/shop_rug.png';
  handSkel = 'animations/backgrounds/merchant_room/hand/merchanthand';
  largeRelics = false;
  tween: any = null;
  closedHandler = false;
  private subscriptions = new SceneSubscriptions();
  dispose() { this.subscriptions.clear(); this.tween?.Kill(); }
  initShop(inv: any, dialogue: any, button: number[]) {
    this.inv = inv;
    this.dialogue = dialogue;
    this.MerchantButton = new MerchantButtonView(button, new SceneContainerView(), () => this.OpenInventory());
    const me = inv?.Player;
    this.Inventory = { open: false, get IsOpen() { return this.open; }, Open: () => this.openRug(), Close: () => this.close(),
      BlockInput: () => this.BlockInput(), UnblockInput: () => this.UnblockInput(),
      OnCardRemovalUsed: () => { this.removalUsed = true; invalidate(); }, Player: me };
    for (const e of list(inv?.AllEntries ?? [])) {
      this.shown.set(e, safeGet(() => e.CreationResult?.Card ?? null, null));
      if (e instanceof G.MerchantRelicEntry || e instanceof G.MerchantPotionEntry) this.bought.set(e, e.Model);
      // NMerchantCard.UpdateVisual keeps its card node while the entry has no card: the inventory's UpdateEntries runs
      // before purchaseCompleted, which still has to fly the bought card to the deck
      this.subscriptions.on(e, 'EntryUpdated', () => { const c = safeGet(() => e.CreationResult?.Card ?? null, null); if (c) this.shown.set(e, c); invalidate(); });
      this.subscriptions.on(e, 'PurchaseFailed', (status: number) => this.purchaseFailed(e, status));
      this.subscriptions.on(e, 'PurchaseCompleted', (status: number, entry: any) => this.purchaseCompleted(status, entry));
    }
    const removal = inv?.CardRemovalEntry;
    if (removal && !G.Hook.ShouldAllowMerchantCardRemoval(me.RunState, me)) removal.SetUsed();
    this.removalUsed = !!removal?.Used;
  }
  get open() { return this.Inventory.open; }
  get proceedOn() { return !this.open; }
  get backOn() { return this.open && !ui.overlays.length; }
  /** NMerchantRoom.FoulPotionThrown is shared by the standard and Blitz merchants. */
  FoulPotionThrown(_potion: any) {
    audio.playOneShot('event:/sfx/npcs/merchant/merchant_thank_yous');
    const l = G.Rng.Chaotic.NextItem(G.LocString, list(this.dialogue.FoulPotionLines));
    if (l && this.MerchantButton.PlayDialogue(l)) NGame.Instance?.ScreenRumble(3 /* Medium */, 1 /* Short */, 1 /* Rumble */);
  }
  /** OpenInventory (the merchant, or the FTUE's hitbox): the rug comes down; closing it re-enables proceed, pulsing. */
  OpenInventory() {
    if (this.open) return;
    this.closedHandler = true;
    this.openRug();
  }
  /** NMerchantInventory.Open / DoOpenAnimation. */
  openRug() {
    if (!seenFtue('merchant_ftue')) G.SaveManager.Instance.MarkFtueAsComplete('merchant_ftue');
    this.tween?.Kill();
    const t = (this.tween = play(this, new $.WebTween().SetParallel()));
    t.TweenProperty(this.fx, 'backstop_a', 0.8, 1).SetEase(EZ.InOut).SetTrans(TR.Sine);
    t.TweenProperty(this.fx, 'rug_y', 80, 0.7).SetEase(EZ.Out).SetTrans(TR.Quint);
    for (const e of list(this.inv.CardEntries)) {
      const r = safeGet(() => e.CreationResult, null);
      if (r?.HasBeenModified) setTimeout(() => { for (const relic of list(r.ModifyingRelics)) safeGet(() => relic.Flash(), undefined); }, 400);
    }
    audio.playOneShot('event:/sfx/npcs/merchant/merchant_welcome');
    this.Inventory.open = true;
    // ShowOnInventoryOpen: OpenInventoryLines (the real merchant has no such loc keys, so he says nothing)
    this.say(safeGet(() => this.dialogue.OpenInventoryLines, []));
    invalidate();
  }
  /** NMerchantInventory.Close (back button / ESC). */
  close() {
    if (!this.open) return;
    this.stopPointing(0);
    this.tween?.Kill();
    const t = (this.tween = play(this, new $.WebTween().SetParallel()));
    t.TweenProperty(this.fx, 'backstop_a', 0, 0.8).SetEase(EZ.InOut).SetTrans(TR.Sine);
    t.TweenProperty(this.fx, 'rug_y', -1000, 0.5).SetEase(EZ.Out).SetTrans(TR.Cubic);
    this.Inventory.open = false;
    if (this.closedHandler) { this.closedHandler = false; this.pulse = true; }
    invalidate();
  }
  BlockInput() { this.blocked = true; invalidate(); }
  UnblockInput() { this.blocked = false; invalidate(); }
  /** NMerchantDialogue.ShowRandom. */
  say(lines: any) {
    const l = list(lines);
    if (!l.length) return;
    const text = safeGet(() => G.Rng.Chaotic.NextItem(G.LocString, l)?.GetFormattedText() ?? '', '');
    if (!text) return;
    this.line = { text, x: G.Rng.Chaotic.NextFloat$2(450, 1450), gen: this.line.gen + 1 };
    invalidate();
  }
  /** NMerchantHand.PointAtTarget / StopPointing. */
  pointAt(x: number, y: number) { this.hand.home = 0; this.hand.tx = x - 50; this.hand.ty = y - 50; }
  stopPointing(linger: number) { this.hand.home = performance.now() + linger * 1000; }
  purchaseFailed(e: any, status: number) {
    if (status === G.PurchaseStatus.Success) return;
    this.wiggles.set(e, (this.wiggles.get(e) ?? 0) + 1);
    audio.playOneShot('event:/sfx/npcs/merchant/merchant_dissapointment');
    this.say(safeGet(() => this.dialogue.GetPurchaseSuccessLines(status), []));
  }
  /** The slot's OnSuccessfulPurchase, then NMerchantInventory.OnPurchaseCompleted. */
  purchaseCompleted(status: number, entry: any) {
    const el = this.slotEls.get(entry);
    const at = this.slotOrigin(entry);
    if (at) { this.pointAt(at[0], at[1]); this.stopPointing(2); }
    if (entry instanceof G.MerchantCardEntry) {
      const card = this.shown.get(entry);
      const node = card && holderFor(card, el?.querySelector('.card') ?? el ?? null).$_CardNode;
      if (node) {
        NRun.Instance.GlobalUi.ReparentCard(node);
        const target = G.PileTypeExtensions.GetTargetPosition(G.PileType.Deck, node);
        G.GodotTreeExtensions.AddChildSafely(NRun.Instance.GlobalUi.TopBar.TrailContainer, N('Vfx.NCardFlyVfx').Create(node, target, true, card.Owner.Character.TrailPath));
      }
      this.shown.set(entry, safeGet(() => entry.CreationResult?.Card ?? null, null));
    } else if (entry instanceof G.MerchantRelicEntry || entry instanceof G.MerchantPotionEntry) {
      // the top-bar icon starts where the slot's icon is (its NRelic icon / NPotion top-left)
      const r = logicalRect(el?.querySelector('.shop-relic, .shop-potion') ?? null);
      const at = r ? new $.Vector2(r[0], r[1]) : null;
      const model = this.bought.get(entry);
      if (model && entry instanceof G.MerchantRelicEntry) NRun.Instance.GlobalUi.RelicInventory.AnimateRelic(model, at);
      else if (model) NRun.Instance.GlobalUi.TopBar.PotionContainer.AnimatePotion(model, at);
      this.bought.set(entry, entry.Model);
    }
    audio.playOneShot('event:/sfx/npcs/merchant/merchant_thank_yous');
    this.say(safeGet(() => this.dialogue.GetPurchaseSuccessLines(status), []));
    invalidate();
  }
  /** A slot's GlobalPosition (its origin on the rug). */
  slotOrigin(entry: any): [number, number] | null {
    const o = shopSlotOrigin(this.inv, entry, this.slots);
    return o && [o[0], o[1] + this.fx.RugY - 80 - view.oy]; // the rug's y is from the screen's top
  }
  async buy(entry: any) {
    try { await purchase(entry, this.inv); }
    catch (error) { if (!canceled(error)) throw error; }
  }
};
/** NMerchantRoom (MerchantButton at (1206, 468), 270 × 330). */
export class MerchantView extends merchantShop(NStandardMerchantRoom) {
  constructor(public Room: any, public players: any) {
    super();
    this.initShop(G.RunManager.Instance.MerchantSynchronizer.GetLocalInventory(), G.MerchantRoom.Dialogue, [1206, 468, 270, 330]);
    this.MerchantButton.IsLocalPlayerDead = safeGet(() => G.LocalContext.GetMe$IEnumerablePlayer(players).Creature.IsDead, false);
    this.MerchantButton.PlayerDeadLines = this.dialogue.PlayerDeadLines;
  }
  /** HideScreen: the merchant tip the first time (when the rug was never opened), else the map. */
  proceed() {
    if (!seenFtue('merchant_ftue')) { void showFtue('merchant_ftue', 'MERCHANT_FTUE', () => this.OpenInventory()); return; }
    G.RunManager.Instance.Proceed();
  }
}
/** merchant_inventory.tscn: slot origins with the rug open (y 80). */
export const SHOP_SLOTS = {
  cards: [[437, 383], [700, 383], [961, 383], [1220, 383], [1486, 380]],
  colorless: [[502, 756], [776, 756]],
  relics: [[989, 675], [1139, 675], [1289, 675]],
  potions: [[989, 819], [1139, 819], [1289, 819]],
  removal: [1488, 758] as number[] | null,
};
type ShopSlots = typeof SHOP_SLOTS;
export function shopSlotOrigin(inv: any, e: any, slots: ShopSlots = SHOP_SLOTS): number[] | null {
  const at = (l: any, xs: number[][]) => { const i = list(l).indexOf(e); return i >= 0 ? xs[i] ?? null : null; };
  if (inv.IsBlitzShop) return at(inv.BlitzEntries, BLITZ_SLOTS);
  return at(inv.CharacterCardEntries, slots.cards) ?? at(inv.ColorlessCardEntries, slots.colorless) ?? at(inv.RelicEntries, slots.relics)
    ?? at(inv.PotionEntries, slots.potions) ?? (e === inv.CardRemovalEntry ? slots.removal : null);
}
NStandardMerchantRoom.Create = (players: any) => {
  NMapScreen.Instance?.SetTravelEnabled(true);
  return new MerchantView(G.RunManager.Instance.State.CurrentRoom, players);
};

// The six origins on the open merchant_inventory.tscn rug.
export const BLITZ_SLOTS = [[533,400], [1014,373], [1409,435], [555,759], [949,717], [1365,769]];
export class BlitzMerchantView extends merchantShop(NBlitzMerchantRoom) {
  kind = 'blitz-shop';
  completed = false;
  refreshScene?: () => void;
  constructor(public players: any, public background: any) {
    super();
    this.initShop(G.RunManager.Instance.MerchantSynchronizer.GetLocalInventory(), G.MerchantRoom.Dialogue, [1175,351,351,463]);
    const me = G.LocalContext.GetMe$IEnumerablePlayer(players);
    this.MerchantButton.IsLocalPlayerDead = me.Creature.IsDead;
    this.MerchantButton.PlayerDeadLines = this.dialogue.PlayerDeadLines;
    NMapScreen.Instance?.SetTravelEnabled(true);
  }
  pointAt(x: number, y: number) { super.pointAt(x - 18, y); }
  close() {
    super.close();
    if (!this.inv.BlitzChoicesRemaining) this.completed = true;
    this.refreshScene?.();
  }
  purchaseCompleted(status: number, entry: any) { super.purchaseCompleted(status, entry); this.refreshScene?.(); }
  proceed() { G.RunManager.Instance.Proceed(); }
}
NBlitzMerchantRoom.Create = (players: any, background: any) => new BlitzMerchantView(players, background);

/** fake_merchant_inventory.tscn: the six relic slots (Large icons) with the rug open (y 80). */
const FAKE_SLOTS: ShopSlots = { cards: [], colorless: [], potions: [], removal: null, relics: [[987, 298], [1262, 368], [855, 596], [1128, 663], [1463, 578], [941, 927]] };
const NFakeMerchant = N('Events.Custom.NFakeMerchant');
/**
 * NFakeMerchant, the Fake Merchant event's custom layout (ui/shop.tsx FakeMerchantScreen): the event's relic inventory
 * on the fake rug, MerchantButton at (1164, 361), 270 × 437. Proceed works at once (not pulsing until the rug was
 * closed); 0.75 s in the merchant laughs and says a welcome line. After his fight (StartedFight) he is gone, and if
 * the player took his rug the floor skeleton's "rug" bone is hidden.
 */
export class FakeMerchantView extends merchantShop(NFakeMerchant) {
  private readonly lifetime = new $.CancellationTokenSource();
  dispose() {
    this.lifetime.Cancel();
    super.dispose();
  }
  event: any = null;
  players: any[] = [];
  /** FakeMerchantBackground's "rug" bone is hidden (StartedFight and the player owns FakeMerchantsRug). */
  rugHidden = false;
  /** StartCharacterAnimation's rolls: relaxed_loop's time scale U(0.9, 1.1) and track time offset U(−0.5, 0.5). */
  charAnim = [1, 0];
  /** ICustomEventNode.Initialize (EventModel.SetNode). */
  Initialize(ev: any) {
    this.event = ev;
    this.players = list(ev.Owner.RunState.Players);
  }
  get me() { return G.LocalContext.GetMe$IEnumerablePlayer(this.players); }
  /** _Ready (AfterRoomIsLoaded's character is drawn by ui/shop.tsx). */
  ready() {
    this.slots = FAKE_SLOTS;
    this.rug = 'images/events/custom/fake_merchant_rug.png';
    this.handSkel = 'animations/backgrounds/fake_merchant_room/hand/fakemerchanthand';
    this.largeRelics = true;
    this.initShop(this.event.Inventory, G.FakeMerchant.Dialogue, [1164, 361, 270, 437]);
    if (this.event.StartedFight) {
      this.MerchantButton.Hide();
      this.rugHidden = this.me.GetRelic(G.FakeMerchantsRug) != null;
    } else {
      this.MerchantButton.IsLocalPlayerDead = this.me.Creature.IsDead;
      this.MerchantButton.PlayerDeadLines = this.dialogue.PlayerDeadLines;
    }
    NMapScreen.Instance?.SetTravelEnabled(true);
    // AfterRoomIsLoaded
    this.charAnim = [G.Rng.Chaotic.NextFloat$2(0.9, 1.1), G.Rng.Chaotic.NextFloat$2(-0.5, 0.5)];
    if (!this.event.StartedFight) G.TaskHelper.RunSafely(this.showWelcome());
  }
  /** ShowWelcomeDialogue. */
  async showWelcome() {
    const line = G.Rng.Chaotic.NextItem(G.LocString, list(this.dialogue.WelcomeLines));
    if (!line) return;
    await G.Cmd.Wait$3(0.75, this.lifetime.Token);
    audio.playOneShot('event:/sfx/npcs/reverse_merchant/reverse_merchant_laugh');
    this.MerchantButton.PlayDialogue(line, 4);
  }
  /** HideScreen. */
  proceed() { G.RunManager.Instance.Proceed(); }
  /** FoulPotionThrown: a FoulPotionLines line, held until a second before it goes. */
  async FoulPotionThrown(_potion: any) {
    this.MerchantButton.Disable();
    const l = G.Rng.Chaotic.NextItem(G.LocString, list(this.dialogue.FoulPotionLines));
    if (!l) return;
    const b = this.MerchantButton.PlayDialogue(l);
    if (b) await G.Cmd.Wait$3(b.SecondsToDisplay - 1, this.lifetime.Token);
  }
}
