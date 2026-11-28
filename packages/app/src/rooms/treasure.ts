import { ui, invalidate } from '../store';
import { chestSkin, openChest, chestGold } from '../render/scene';
import { G, $, list, N } from '../game';
import { tcs, play, safeGet, EZ, TR, canceled } from '../bridge/support';
import { seenFtue, showFtue } from '../ui/ftue';

const NTreasureRoom = N('Rooms.NTreasureRoom');
const NMapScreen = N('Screens.Map.NMapScreen');
const NRun = N('NRun');

/**
 * NTreasureRoom + NTreasureRoomRelicCollection (drawn by ui/treasure.tsx), single player: the chest opens on a click
 * (banner in, the act's sound, gold coins), the relic rises into place and is taken with a click (it flies to the top
 * bar), then the banner leaves and proceed appears. An empty chest says so and completes after a second.
 */
export class TreasureView extends NTreasureRoom {
  kind = 'treasure';
  opened = false;
  banner: '' | 'in' | 'out' = '';
  collection = false;
  empty = false;
  relics: any[] = [];
  clickable = false;
  claimed = false;
  fx = { CollectionA: 0, ChestA: 1, HolderY: 150, HolderV: 0 };
  paint?: () => void;
  private openedAt = 0;
  private done: any = null;
  private synchronizer: any = null;
  private awarded: any = null;
  private disposed = false;
  dispose() {
    this.disposed = true;
    if (this.awarded && this.synchronizer) this.synchronizer.RelicsAwarded = $.dremove(this.synchronizer.RelicsAwarded, this.awarded);
    this.awarded = null;
    this.done?.TrySetResult();
  }
  constructor(public room: any, public runState: any) { super(); }
  canSkip = false;
  get proceedOn() { return (this.claimed || this.canSkip) && !ui.overlays.length; }
  relicOffsetX(index: number) { return (index - (this.relics.length - 1) / 2) * 260; }
  /** OpenChest. */
  async open() {
    if (this.opened) return;
    this.opened = true;
    this.banner = 'in';
    chestSkin(false);
    openChest();
    G.SfxCmd.Play$2(this.runState.Act.ChestOpenSfx);
    invalidate();
    const gold = await this.room.DoNormalRewards();
    if (gold > 0) void chestGold(gold);
    await this.room.DoExtraRewardsIfNeeded();
    if (this.disposed) return;
    const sync = this.synchronizer = G.RunManager.Instance.TreasureRoomRelicSynchronizer;
    this.awarded = (results: any, finalRound: boolean) => {
      void this.onAwarded(results, finalRound).catch(error => { if (!canceled(error)) console.error('Treasure relic award', error); });
    };
    sync.RelicsAwarded = $.dcombine(sync.RelicsAwarded, this.awarded);
    this.done = tcs();
    this.animIn(list(sync.CurrentRelics));
    void this.relicFtue();
    const skip = new $.CancellationTokenSource();
    void this.enableSkipAfterDelay(skip.Token);
    try { await this.done.Task; }
    finally { skip.Cancel(); this.canSkip = false; }
    if (this.disposed) return;
    this.banner = 'out';
    NMapScreen.Instance?.SetTravelEnabled(true);
    this.claimed = true;
    // AnimOut
    const t = play(this, new $.WebTween().SetParallel());
    t.TweenProperty(this.fx, 'collection_a', 0, 0.3);
    t.TweenProperty(this.fx, 'chest_a', 1, 0.3);
    t.whenFinished(() => { this.collection = false; invalidate(); });
    invalidate();
  }
  private async enableSkipAfterDelay(token: any) {
    try {
      await G.Cmd.Wait$3(2.5, token);
      if (!token.IsCancellationRequested && !this.disposed) { this.canSkip = true; invalidate(); }
    } catch (error) { if (!canceled(error)) throw error; }
  }
  /** InitializeRelics + AnimIn: the collection fades in over the dimmed chest; the relic comes up from black, 150 px low. */
  private animIn(relics: any[]) {
    this.relics = relics;
    this.collection = true;
    this.openedAt = performance.now();
    const t = play(this, new $.WebTween().SetParallel());
    t.TweenProperty(this.fx, 'collection_a', 1, 0.4).From(0);
    t.TweenProperty(this.fx, 'chest_a', 0.5, 0.4);
    if (!relics.length) {
      this.empty = true;
      const me = G.LocalContext.GetMe$IPlayerCollection(this.runState);
      safeGet(() => list(me.Relics).find((r: any) => r instanceof G.SilverCrucible)?.Flash(), undefined);
      t.TweenCallback(() => { if (!this.disposed) this.synchronizer.CompleteWithNoRelics(); }).SetDelay(1);
      invalidate();
      return;
    }
    this.fx.HolderY = 150;
    this.fx.HolderV = 0;
    const d = 0.2 + 0.2 * Math.random();
    const h = play(this, new $.WebTween().SetParallel());
    h.TweenProperty(this.fx, 'holder_v', 1, 0.2).SetDelay(d);
    h.TweenProperty(this.fx, 'holder_y', 0, 0.6).SetDelay(d).SetEase(EZ.Out).SetTrans(TR.Back);
    h.TweenCallback(() => { this.clickable = true; invalidate(); }).SetDelay(d + 0.6);
    invalidate();
  }
  /** RelicFtueCheck: the first time, the relic takes no clicks for a second, then the tip points at it. */
  private async relicFtue() {
    if (seenFtue('obtain_relic_ftue')) return;
    this.selectionOff = true;
    await G.Cmd.Wait$2(1);
    this.selectionOff = false;
    invalidate();
    void showFtue('obtain_relic_ftue', 'RELIC_FTUE');
  }
  selectionOff = false;
  /** PickRelic: clicks in the first 200 ms after opening are ignored. */
  pick(index: number) {
    if (!this.clickable || this.selectionOff || performance.now() - this.openedAt <= 200) return;
    this.clickable = false;
    G.RunManager.Instance.TreasureRoomRelicSynchronizer.PickRelicLocally(index);
    invalidate();
  }
  /** Show the next set of relics when the rules have another round of picks. */
  private async onAwarded(results: any, finalRound: boolean) {
    const sync = G.RunManager.Instance.TreasureRoomRelicSynchronizer;
    this.clickable = false;
    for (const r of list(results)) {
      if (!r.player) continue;
      const relic = r.relic.ToMutable();
      await G.RelicCmd.Obtain$3(relic, r.player, -1);
      if (G.LocalContext.IsMe$Player(r.player)) {
        NRun.Instance.GlobalUi.RelicInventory.AnimateRelic(relic, new $.Vector2(960 + this.relicOffsetX(r.relicIndex) - 102, 357 + this.fx.HolderY), new $.Vector2(1, 1));
      }
      for (const p of list(r.player.RunState.Players)) if (p !== r.player) p.RelicGrabBag.MoveToFallback(r.relic);
    }
    if (!finalRound) {
      this.animIn(list(sync.CurrentRelics));
      return;
    }
    sync.RelicsAwarded = $.dremove(sync.RelicsAwarded, this.awarded);
    this.awarded = null;
    this.relics = [];
    this.done?.TrySetResult();
    invalidate();
  }
  proceed() {
    if (!this.proceedOn) return;
    if (!this.claimed) {
      this.canSkip = false;
      G.RunManager.Instance.TreasureRoomRelicSynchronizer.SkipRelicLocally();
    }
    G.RunManager.Instance.ProceedFromTerminalRewardsScreen();
  }
}
NTreasureRoom.Create = (room: any, rs: any) => new TreasureView(room, rs);
