import * as audio from './audio';
import { GlobalUiView } from './combat/room';
import { G, $, N } from './game';
import { invalidate, ui, pushOverlay, popOverlay } from './store';
import { transitionView } from './ui/transition';
import { musicController, NAudioManager, AudioManagerView, NRunMusicController } from './bridge/audio';
import { bubbles } from './combat/feedback';
import { closeCardsView, closePauseMenu } from './ui/pause';
import { abandonRunPopup, closeModal } from './ui/modal';
import { safeGet, log, canceled } from './bridge/support';
import { hitStop, screenShake, screenRumble, screenShakeTrauma } from './ui/screenshake';
import { view } from './view';
import { mapView } from './rooms/map';
import { recordDailyScore } from './daily';
import { deathAnimRemaining } from './render/stage';
import { creatureViewsRef } from './combat/targeting';
import './combat/room-view';
import './render/vfx-combat-sequences';
import './render/form-vfx';
import './rooms/event';
import './rooms/rest-site';
import './rooms/merchant';
import './rooms/treasure';
import './rooms/rewards';
import './rooms/card-selection';
import './rooms/crystal-sphere';

const NRun = N('NRun');
const NCombatRoom = N('Rooms.NCombatRoom');
const NMerchantRoom = N('Rooms.NMerchantRoom');
const NMapScreen = N('Screens.Map.NMapScreen');
const NOverlayStack = N('Screens.Overlays.NOverlayStack');
const NCapstoneContainer = N('Screens.Capstones.NCapstoneContainer');
const NGame = N('NGame');

// ------------------------------------------------------------------ run & rooms
export class RunView extends NRun {
  /** NGlobalUi: card previews outside combat, the top bar's deck button and trail container. */
  GlobalUi = new GlobalUiView();
  constructor(public runState: any) {
    super();
    if (runState.GameMode === G.GameMode.Blitz) {
      this.GlobalUi.TopBar.BlitzMap = { destination: null, async TravelToMapCoord(coord) {
        this.destination = coord;
        audio.playOneShot('event:/sfx/ui/map/map_select');
        audio.playOneShot('event:/sfx/ui/wipe_map');
        invalidate();
        await transitionView.RoomFadeOut();
        try { await G.RunManager.Instance.EnterMapCoord(coord); }
        finally { this.destination = null; await transitionView.RoomFadeIn(); invalidate(); }
      } };
    }
    // NRun._Ready: NGlobalUi.Initialize(_state) — the map screen subscribes to RunManager.MapChanged here, and the
    // map GenerateMap installs later is pushed to it through that event.
    this.GlobalUi.Initialize(runState);
  }
  IsInsideTree() { return NRun.Instance === this && ui.screen === 'run'; }
  get MerchantRoom() { return ['shop', 'blitz-shop'].includes(ui.room?.kind) ? ui.room : null; }
  get RunMusicController() { return musicController; }
  SetCurrentRoom(node: any) {
    // NCombatRoom.Instance lives as long as a combat room is on screen (combat-layout events embed one)
    const prev = NCombatRoom.Instance;
    if (node?.kind !== 'combat') NCombatRoom.Instance = node?.combat ?? null;
    NMerchantRoom.Instance = ['shop', 'blitz-shop'].includes(node?.kind) ? node : null;
    if (prev && prev !== NCombatRoom.Instance && prev !== node) prev.dispose?.();
    // the old room's nodes are freed with it: its speech bubbles, and a custom event's scene (its event's Node)
    const old = ui.room as any;
    if (old && old !== node) {
      bubbles.length = 0;
      if (old.kind !== 'combat') old.dispose?.();
    }
    ui.room = node;
    ui.live = node?.kind === 'combat';
    invalidate();
  }
  /** NRun.ShowGameOverScreen: the capstone and the map close; NGameOverScreen goes on the overlay stack. */
  ShowGameOverScreen(result: any) {
    closePauseMenu();
    safeGet(() => NMapScreen.Instance?.Close(false), undefined);
    ui.gameOver = { serializableRun: result.run, runState: this.runState, victory: !!this.runState.CurrentRoom?.IsVictoryRoom };
    pushOverlay({ kind: 'gameover', g: ui.gameOver, UseSharedBackstop: false });
    invalidate();
  }
}

// ------------------------------------------------------------------ overlays used directly by rule code
class OverlayStackView extends NOverlayStack {
  Push(screen: any) { pushOverlay(screen); }
  Remove(screen: any) { popOverlay(screen); }
  Peek() { return ui.overlays[ui.overlays.length - 1] ?? null; }
  get ScreenCount() { return ui.overlays.length; }
  Clear() { for (let o = this.Peek(); o; o = this.Peek()) popOverlay(o); }
}

// ------------------------------------------------------------------ game root
/** NDebugAudioManager (NGame.DebugAudio): events and rest-site options play plain sound files through it. */
const NDebugAudioManager = $.ext('MegaCrit.Sts2.Core.Audio.Debug.NDebugAudioManager') as any;
class DebugAudioView extends NDebugAudioManager {
  Play(name: string, volume = 1, variance = 0) { return audio.playDebug(String(name), volume, variance); }
  Stop(id: number, fade = 0.5) { audio.stopDebug(id, fade); }
  SetMasterAudioVolume() {}
  SetSfxAudioVolume() {}
}
class GameView extends NGame {
  Transition = transitionView;
  IsInsideTree() { return NGame.Instance === this; }
  ReturnToMainMenu() { return $.toTask(import('./flow').then(f => f.toMenu())); }
  ReturnToMainMenuAfterRun() { return this.ReturnToMainMenu(); }
  /** NGame.CurrentRunNode: the running NRun (Nightmare adds its VFX to CurrentRunNode.GlobalUi). */
  get CurrentRunNode() { return NRun.Instance; }
  DoHitStop(strength: number, duration: number) { hitStop(strength, duration); }
  /** NGame.ScreenShake / ScreenRumble / ScreenShakeTrauma → NScreenShake (ui/screenshake.ts). */
  ScreenShake(strength: number, duration = 1, degAngle = -1) { screenShake(strength, duration, degAngle); }
  ScreenRumble(strength: number, duration = 1, style = 1) { screenRumble(strength, duration, style); }
  ScreenShakeTrauma(strength: number) { screenShakeTrauma(strength); }
  /**
   * The frame, whose centre is the viewport's (DecimillipedeSegment's rocks, VfxCmd's full-screen effects); what the
   * rule layer measures from its size's far edges is moved to the viewport's below (pileTarget).
   */
  GetViewportRect() { return { Position: new $.Vector2(0, 0), Size: new $.Vector2(1920, 1080) }; }
}
/** PileTypeExtensions.GetTargetPosition: the hand's target is the viewport's bottom centre, "none" its bottom-right corner. */
const pileTarget = G.PileTypeExtensions.GetTargetPosition;
G.PileTypeExtensions.GetTargetPosition = (type: number, node: any) => {
  const p = pileTarget(type, node);
  if (type !== G.PileType.Hand && type !== G.PileType.None) return p;
  return new $.Vector2(p.X + (type === G.PileType.None ? view.ox : 0), p.Y + view.oy);
};
NGame.IsReleaseGame = () => true;
NGame.IsMainThread = () => true;

// ------------------------------------------------------------------ install
// These singletons exist only while their original scene is mounted.
const SCENE_SINGLETONS = new Set([
  'NRun', 'Audio.NRunMusicController', 'Screens.Capstones.NCapstoneContainer',
  'Screens.Map.NMapScreen', 'Screens.Overlays.NOverlayStack', 'Combat.NCardPlayQueue', 'Combat.NPlayerHand',
  'Rooms.NCombatRoom', 'Rooms.NEventRoom', 'Rooms.NRestSiteRoom', 'Rooms.NMerchantRoom',
  'Rooms.NTreasureRoom', 'Screens.Bestiary.NBestiary',
]);
function fillSingletons() {
  const pre = 'MegaCrit.Sts2.Core.Nodes.';
  for (const key of $.extKeys().stubs as string[]) {
    if (!key.startsWith(pre) || SCENE_SINGLETONS.has(key.slice(pre.length))) continue;
    const cls = $.ext(key);
    const d = Object.getOwnPropertyDescriptor(cls, 'Instance');
    if (!d || !d.get || cls.Instance != null) continue;
    cls.Instance = $.dummy(cls);
  }
}

export function installBridge() {
  // ActionExecutor waits for a frame while paused. A synchronously completed task spins forever.
  N('GodotExtensions.NodeUtil').AwaitProcessFrame = (node: any, token: any) => {
    const frame = new $.TaskCompletionSource();
    const canWait = () => !token?.IsCancellationRequested && !!N('GodotExtensions.NodeUtil').GetTreeOrNull(node);
    if (!canWait()) { frame.TrySetCanceled(); return frame.Task; }
    $.onFrame((dt: number) => {
      if (!canWait()) frame.TrySetCanceled();
      else frame.TrySetResult(dt);
      return false;
    });
    return frame.Task;
  };
  NAudioManager.Instance = new AudioManagerView();
  NGame.Instance = new GameView();
  const popup = N('CommonUi.NAbandonRunConfirmPopup');
  popup.Create = (menu: any) => G.TestMode.IsOn ? null : {
    async open() {
      if (await abandonRunPopup()) {
        if (menu) menu.AbandonRun(); else G.RunManager.Instance.Abandon();
      }
    },
  };
  N('CommonUi.NModalContainer').Instance = { Add: (screen: any) => screen?.open?.(), Clear: closeModal };
  NDebugAudioManager.Instance = new DebugAudioView();
  fillSingletons();
  // Godot scene/texture preloading has no web equivalent: assets stream on demand
  for (const k of Object.getOwnPropertyNames(G.PreloadManager)) if (/^Load/.test(k) && typeof G.PreloadManager[k] === 'function') G.PreloadManager[k] = () => $.Task.CompletedTask;
  // DailyRunUtility.UploadScore goes to a platform leaderboard: keep the day's first score locally instead
  G.DailyRunUtility.UploadScore = (time: any, score: number) => { recordDailyScore(time, score); return $.Task.CompletedTask; };
  // NCombatUi / NPower refresh on the tracker's (frame-deferred, coalesced) notifications
  const tracker = G.CombatManager.Instance.StateTracker;
  tracker.CallCombatStateChangedDeferred = function () {
    return $.async(function* (this: any) {
      yield $.nextFrame();
      const state = this._state;
      if (!state?.Creatures.Count) return;
      // Defeat may remove the local creature before the deferred notification runs.
      state.GetPlayer(G.LocalContext.NetId)?.PlayerCombatState?.RecalculateCardValues();
      this.CombatStateChanged?.(state);
    }, this);
  };
  tracker.CombatStateChanged = $.dcombine(tracker.CombatStateChanged, () => { NCombatRoom.Instance?.Ui?.Hand?.OnCombatStateChanged?.(); invalidate(); });
  // NCombatUi.OnCombatWon: offer rewards once the death animations are done (ShowRewards), or proceed after 1 s
  G.CombatManager.Instance.CombatWon = $.dcombine(G.CombatManager.Instance.CombatWon, (room: any) => {
    const run = async () => {
      if (!room.Encounter.ShouldGiveRewards) { await NCombatRoom.Instance?.Ui.ProceedWithoutRewards(); return; }
      const num = deathAnimRemaining();
      if (room.RoomType === G.RoomType.Boss) await G.Cmd.CustomScaledWait(num * 0.5, num + 1);
      else await G.Cmd.CustomScaledWait(0.5, num + 1);
      const me = room.CombatState?.Players?.[0] ?? G.RunManager.Instance.State.Players[0];
      await G.RewardsCmd.OfferForRoomEnd(me, room);
    };
    run().catch(e => { if (!canceled(e)) console.error(e); });
  });
  // NOrbManager.OnCombatSetup: the players' orb slots fly out
  G.CombatManager.Instance.CombatSetUp = $.dcombine(G.CombatManager.Instance.CombatSetUp, () => {
    for (const v of creatureViewsRef.get()) (v as any).OrbManager?.onCombatSetup();
  });
  // NCombatUi.AnimOut (CombatEnded): the hand sinks away and the play queue gives its cards back; NCreature.OnCombatEnded
  // clears the orbs
  G.CombatManager.Instance.CombatEnded = $.dcombine(G.CombatManager.Instance.CombatEnded, () => {
    for (const v of creatureViewsRef.get()) (v as any).OrbManager?.ClearOrbs();
    NCombatRoom.Instance?.Ui.onCombatEnded();
  });
  log('installed');
}
export function attachRun(runState: any) {
  NMapScreen.Instance = mapView;
  NCapstoneContainer.Instance = Object.assign($.dummy(NCapstoneContainer), {
    Close() { closeCardsView(); closePauseMenu(); },
    CleanUp() { if (G.RunManager.Instance.IsSingleplayerOrFakeMultiplayer) G.CombatManager.Instance.Unpause(); },
  });
  NOverlayStack.Instance = new OverlayStackView();
  NRunMusicController.Instance = musicController;
  NRun.Instance = new RunView(runState);
  musicController.SetRunState(runState);
  musicController.UpdateMusic();
}

export function detachRun() {
  NRun.Instance?.SetCurrentRoom(null);
  NRun.Instance = null;
  NMapScreen.Instance = null;
  NOverlayStack.Instance = null;
  NCapstoneContainer.Instance = null;
  NRunMusicController.Instance = null;
  musicController.StopMusic();
  musicController.SetRunState(null);
}
