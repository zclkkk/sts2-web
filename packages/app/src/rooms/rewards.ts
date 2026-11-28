import { holderFor } from '../bridge/card-holder';
import { NDebugAudio, safeGet, play, EZ, TR, tcs, canceled } from '../bridge/support';
import { list, G, $, N } from '../game';
import { pushOverlay, hideBackstop, popOverlay, invalidate } from '../store';
import { seenFtue, showFtue } from '../ui/ftue';

const NRewardsScreen = N('Screens.NRewardsScreen');
const NRun = N('NRun');
const NCardRewardSelectionScreen = N('Screens.CardSelection.NCardRewardSelectionScreen');
const NChooseACardSelectionScreen = N('Screens.CardSelection.NChooseACardSelectionScreen');
const NChooseABundleSelectionScreen = N('Screens.CardSelection.NChooseABundleSelectionScreen');

// ------------------------------------------------------------------ rewards & card choices
// The overlay screens' state and behaviour (ui/overlays.tsx draws them). Each follows its Godot class: IOverlayScreen
// callbacks from the stack (store.ts), the completion sources the rule layer awaits, and the tweens it starts.
/** NRewardsScreen: reward buttons (claimed ones go away), the textured window and the Proceed / Skip button. */
export class RewardsView extends NRewardsScreen {
  kind = 'rewards';
  buttons: any[] = [];
  skipped = new Set<any>();
  busy = new Set<any>();
  complete = false;
  proceedOn = false; pulse = false; skipLabel = true; proceedHidden = false;
  /** Window modulate (V rgb, A alpha) and its y offset; the reward list's scroll (y inside the mask). */
  fx = { WinV: 0, WinA: 0, WinY: 0 };
  scroll = { y: 35, target: 35 };
  paint?: () => void;
  private fade: any = null;
  constructor(public rewardsSet: any, public isTerminal: boolean, public runState: any) {
    super();
    NDebugAudio()?.Play('victory.mp3');
  }
  get UseSharedBackstop() { return true; }
  get IsComplete() { return this.complete; }
  showRewards() {
    this.buttons = list(this.rewardsSet.Rewards);
    for (const b of this.buttons) safeGet(() => b.MarkContentAsSeen(), undefined);
    pushOverlay(this);
    this.updateScreenState();
  }
  private tryEnableProceed() {
    if (this.rewardsSet.DisallowSkipping && this.buttons.length) return;
    if (safeGet(() => G.Hook.ShouldProceedToNextMapPoint(this.runState), true) && !this.proceedOn) {
      if (this.isTerminal && this.buttons.length === 0) hideBackstop();
      this.proceedOn = true;
    }
  }
  private updateScreenState() {
    if (this.buttons.length === 0) {
      if (this.isTerminal) {
        this.fade?.Kill();
        this.fade = play(this, new $.WebTween().SetParallel());
        this.fade.TweenProperty(this.fx, 'win_a', 0, 0.25);
        hideBackstop();
        this.skipLabel = false; this.pulse = true; this.complete = true;
      } else popOverlay(this);
    }
    if (rewardListHeight(this.buttons) < 400) this.scroll.target = 35;
    invalidate();
  }
  /** NRewardButton.GetReward (a button in a linked set claims the whole set). */
  /** NRewardButton.GetReward: a claimed relic or potion flies to the top bar from the button's icon (`iconAt`). */
  async claim(b: any, set?: any, iconAt?: number[] | null) {
    if (this.busy.size) return;
    this.busy.add(b);
    invalidate();
    let ok = false;
    try {
      const sync = G.RunManager.Instance.RewardsSetSynchronizer;
      if (set) {
        ok = await b.SelectUnsynchronized();
        if (ok) {
          set.OnSkipped();
          await sync.SelectLocalReward(set);
        }
      } else ok = await sync.SelectLocalReward(b);
    } catch (error) {
      if (canceled(error)) return;
      console.error(error);
    } finally { this.busy.delete(b); }
    if (ok) {
      const at = iconAt ? new $.Vector2(iconAt[0], iconAt[1]) : null;
      const gui = NRun.Instance.GlobalUi;
      if (b instanceof G.RelicReward && b.ClaimedRelic) gui.RelicInventory.AnimateRelic(b.ClaimedRelic, at);
      else if (b instanceof G.PotionReward) gui.TopBar.PotionContainer.AnimatePotion(b.ClaimedPotion, at);
      this.collected(set ?? b);
    } else if (!set) this.skippedFrom(b);
    invalidate();
  }
  private collected(b: any) {
    this.buttons = this.buttons.filter((x) => x !== b);
    this.updateScreenState();
    if (this.buttons.length > 0 || this.isTerminal) {
      this.tryEnableProceed();
      if (!this.buttons.some((x) => !this.skipped.has(x))) this.pulse = true;
    }
  }
  private skippedFrom(b: any) { this.skipped.add(b); if (!this.buttons.some((x) => !this.skipped.has(x))) this.pulse = true; }
  /** NRewardsScreen.OnProceedButtonPressed. */
  proceed() {
    if (!this.proceedOn || this.busy.size) return;
    const rs = this.runState, room = rs.CurrentRoom;
    const { BossMapPoint, SecondBossMapPoint } = rs.Map;
    if (this.isTerminal && SecondBossMapPoint && rs.CurrentMapPoint === BossMapPoint) {
      G.RunManager.Instance.ProceedFromTerminalRewardsScreen();
      return;
    }
    if (this.isTerminal && (room?.RoomType === G.RoomType.Boss || room?.IsVictoryRoom)
      && rs.CurrentMapPoint === (SecondBossMapPoint ?? BossMapPoint)) {
      this.proceedOn = false; invalidate();
      G.RunManager.Instance.ActChangeSynchronizer.SetLocalPlayerReady();
      return;
    }
    if (this.isTerminal) {
      if (this.skipLabel) {
        if (seenFtue('combat_reward_ftue')) G.RunManager.Instance.ProceedFromTerminalRewardsScreen();
        else { this.proceedHidden = true; invalidate(); void showFtue('combat_reward_ftue', 'REWARDS_FTUE').then(() => { this.proceedHidden = false; invalidate(); }); }
        return;
      }
      if (rs.ActFloor > 4) G.SaveManager.Instance.MarkFtueAsComplete('combat_reward_ftue');
      G.RunManager.Instance.ProceedFromTerminalRewardsScreen();
      return;
    }
    popOverlay(this);
  }
  AfterOverlayShown() {
    this.tryEnableProceed();
    if (!this.complete) {
      this.fade?.CustomStep(1e3);
      const t = (this.fade = play(this, new $.WebTween().SetParallel()));
      t.TweenProperty(this.fx, 'win_v', 1, 0.5);
      t.TweenProperty(this.fx, 'win_a', 1, 0.5);
      t.TweenProperty(this.fx, 'win_y', 0, 0.5).SetEase(EZ.Out).SetTrans(TR.Back).From(100);
    }
    invalidate();
  }
  AfterOverlayHidden() {
    this.proceedOn = false;
    if (!this.complete) {
      this.fade?.CustomStep(1e3);
      this.fade = play(this, new $.WebTween());
      this.fade.TweenProperty(this.fx, 'win_a', 0, 0.25);
    }
    invalidate();
  }
  /** Whatever was left unclaimed is recorded as skipped. */
  AfterOverlayClosed() {
    const rm = G.RunManager.Instance;
    const sync = rm.RewardsSetSynchronizer;
    if (rm.IsInProgress && !rm.IsCleaningUp && !sync.IsRewardsSetCompleted$1(this.rewardsSet)) sync.SkipLocalRewardsSet();
    this.proceedOn = false;
  }
}
/** Reward list height: 86 px buttons (linked sets: their buttons + 3 px gaps + 30 px margins), 10 px apart. */
export function rewardListHeight(buttons: any[]) {
  return buttons.reduce((h, b, i) => h + (i ? 10 : 0) + (b instanceof G.LinkedRewardSet ? list(b.Rewards).length * 86 + (list(b.Rewards).length - 1) * 3 + 30 : 86), 0);
}
NRewardsScreen.ShowScreen = (set: any, isTerminal: boolean, rs: any) => {
  const view = new RewardsView(set, isTerminal, rs);
  view.showRewards();
  return view;
};

/** Shared by the card rows: the cards fly out of the row's centre (0.5 s Expo Out) and fade up from black (1 s Cubic Out). */
export class CardRowView {
  fx: { X: number; V: number }[] = [];
  gen = 0;
  clickable = false;
  visible = true;
  paint?: () => void;
  protected layoutRow(n: number, spacing: number) {
    this.gen++;
    this.fx = Array.from({ length: n }, () => ({ X: 0, V: 0 }));
    const t = play(this, new $.WebTween().SetParallel());
    this.fx.forEach((f, i) => {
      t.TweenProperty(f, 'x', (i - (n - 1) / 2) * spacing, 0.5).SetEase(EZ.Out).SetTrans(TR.Expo);
      t.TweenProperty(f, 'v', 1, 1).SetEase(EZ.Out).SetTrans(TR.Cubic).From(0);
    });
    invalidate();
  }
  /** DisableCardsForShortTimeAfterOpening: clicks are ignored for 0.35 s. */
  protected lockClicks() { this.clickable = false; setTimeout(() => { this.clickable = true; invalidate(); }, 350); }
  AfterOverlayShown() { this.visible = true; invalidate(); }
  AfterOverlayHidden() { this.visible = false; invalidate(); }
}
/** NCardRewardSelectionScreen: send the selected option to CardReward and keep its holder for the deck animation. */
export class CardRewardView extends CardRowView {
  kind = 'cardreward';
  cards: any[] = [];
  results: any[] = [];
  alternatives: any[] = [];
  taken = new Set<any>();
  /** The picked cards' NCard nodes (they fly to the deck carrying their reward glow: ui/reward-glow.tsx). */
  flying = new Map<any, any>();
  private holders = new Map<any, any>();
  private options: any;
  private pending: any = null;
  constructor(options: any, alts: any) { super(); this.RefreshOptions(options, alts); }
  get UseSharedBackstop() { return true; }
  RefreshOptions(options: any, alts: any) {
    this.options = options;
    this.results = list(options);
    this.cards = this.results.map((o: any) => o.Card ?? o);
    this.alternatives = list(alts);
    this.taken.clear();
    this.layoutRow(this.cards.length, 350);
    for (const r of this.results) for (const relic of list(safeGet(() => r.ModifyingRelics, []))) safeGet(() => relic.Flash(), undefined);
  }
  OptionSelected() { this.pending = tcs(); return this.pending.Task; }
  GetCardHolder(card: any) { return this.holders.get(card) ?? null; }
  private finish(index: number | null) {
    const pending = this.pending;
    this.pending = null;
    pending?.TrySetResult(index);
  }
  select(card: any, el: Element | null) {
    if (!this.clickable || !this.pending) return;
    const index = list(this.options).findIndex((option: any) => (option.Card ?? option) === card);
    if (index < 0) return;
    this.taken.add(card);
    const h = holderFor(card, el);
    this.holders.set(card, h);
    this.flying.set(card, h.$_CardNode);
    this.finish(index);
    invalidate();
  }
  alt(a: any) {
    const index = this.alternatives.indexOf(a);
    if (index >= 0) this.finish(list(this.options).length + index);
  }
  AfterOverlayOpened() {
    if (!seenFtue('power_card_ftue') && this.cards.some((c) => c.Type === G.CardType.Power)) void showFtue('power_card_ftue', 'POWER_FTUE');
    this.lockClicks();
  }
  AfterOverlayClosed() { this.pending?.TrySetCanceled(); this.pending = null; }
}
NCardRewardSelectionScreen.ShowScreen = (options: any, alternatives: any) => { const v = new CardRewardView(options, alternatives); pushOverlay(v); return v; };

/** NChooseACardSelectionScreen: three cards at 340 px, an optional skip; the pick closes the screen. */
export class ChooseACardView extends CardRowView {
  kind = 'chooseacard';
  A = 1;
  peeking = false;
  private done = tcs();
  constructor(public cards: any[], public canSkip: boolean) { super(); this.layoutRow(cards.length, 340); }
  get UseSharedBackstop() { return true; }
  CardsSelected() { return this.done.Task.ContinueWith((t: any) => { popOverlay(this); return t.Result; }); }
  select(card: any) { if (this.clickable && !this.peeking) this.done.TrySetResult([card]); }
  skip() { this.done.TrySetResult([]); }
  AfterOverlayOpened() {
    this.A = 0;
    this.lockClicks();
    const t = play(this, new $.WebTween());
    t.TweenProperty(this, 'a', 1, 0.2);
  }
  AfterOverlayClosed() { this.peeking = false; this.done.TrySetCanceled(); }
}
NChooseACardSelectionScreen.ShowScreen = (cards: any, canSkip: boolean) => { const v = new ChooseACardView(list(cards), canSkip); pushOverlay(v); return v; };

/** NChooseABundleSelectionScreen: stacked bundles; clicking one spreads its cards for Cancel / Confirm. */
export class BundleView {
  kind = 'bundle';
  A = 1;
  picked = -1;
  visible = true;
  paint?: () => void;
  private done = tcs();
  constructor(public bundles: any[][], public canSkip: boolean) {}
  get UseSharedBackstop() { return true; }
  CardsSelected() { return this.done.Task.ContinueWith((t: any) => { popOverlay(this); return t.Result; }); }
  pick(i: number) { this.picked = i; invalidate(); }
  cancel() { this.picked = -1; invalidate(); }
  /** ConfirmSelection: every card of the bundle flies to the deck from where it is shown. */
  confirm(els: (Element | null)[]) {
    const b = this.bundles[this.picked];
    b.forEach((card, i) => {
      const node = holderFor(card, els[i]).$_CardNode;
      if (!node) return;
      NRun.Instance.GlobalUi.ReparentCard(node);
      const target = G.PileTypeExtensions.GetTargetPosition(G.PileType.Deck, node);
      G.GodotTreeExtensions.AddChildSafely(NRun.Instance.GlobalUi.TopBar.TrailContainer, N('Vfx.NCardFlyVfx').Create(node, target, true, card.Owner.Character.TrailPath));
    });
    this.done.TrySetResult([b]);
  }
  skip() { if (this.canSkip) this.done.TrySetResult([]); }
  AfterOverlayClosed() { this.done.TrySetCanceled(); }
  AfterOverlayOpened() { this.A = 0; const t = play(this, new $.WebTween()); t.TweenProperty(this, 'a', 1, 0.4); }
  AfterOverlayShown() { this.visible = true; invalidate(); }
  AfterOverlayHidden() { this.visible = false; invalidate(); }
}
NChooseABundleSelectionScreen.ShowScreen = (bundles: any, canSkip = false) => { const v = new BundleView(list(bundles).map((b: any) => list(b)), canSkip); pushOverlay(v); return v; };
