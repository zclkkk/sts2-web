import * as audio from '../audio';
import { safeGet } from '../bridge/support';
import { G, $, list, N } from '../game';
import { addPowerPop, bigIcon } from './feedback';
import { invalidate } from '../store';
import { targetManager, creatureViewsRef } from './targeting';
import { setTips, hoverTipsOf, setTip } from '../ui/tooltip';
import { OrbManagerView } from '../ui/orbs';
import { layoutCreatures, activeStage, visualsKey } from '../render/stage';
import { spineIndex } from '../assets';
import { createCombatNodes, type CombatUiView } from './room';
import { playCombatVfx } from '../render/cardfx';
import { ContainerNode } from './nodes';
import { KaiserCrabView } from './kaiser-crab';
import { roomBackgroundRng } from '../render/scene';

const NCreature = N('Combat.NCreature');
const NCombatRoom = N('Rooms.NCombatRoom');
const NRun = N('NRun');

NCreature.GetOstyOffsetFromPlayer = (osty: any) => {
  const slot = NCombatRoom.Instance?.GetCreatureNode(osty.PetOwner.Creature)?.slot;
  const offset = G.Osty.MinOffset.Lerp(G.Osty.MaxOffset, Math.min(1, Math.max(0, osty.MaxHp / 150)));
  return new $.Vector2(offset.X + (slot ? slot.w / slot.s / 2 : 0), offset.Y);
};

/**
 * NIntent (ui/creature-ui.tsx draws it): the intent it shows and its targets (UpdateIntent), whether it is frozen (no
 * refresh on combat-state changes), its bob's time offset (radians) and its last PlayPerform (the particle burst).
 */
export interface IntentNode { intent: any; targets: any; frozen: boolean; offset: number; perform: number; anim?: string; label?: string; tex?: string | null }
const isInstant = () => safeGet(() => G.SaveManager.Instance.PrefsSave.FastMode === G.FastModeType.Instant, false);

/** Visual stand-in for NCreature: records animation requests for the Pixi stage; hover and the selection reticle. */
export class CreatureView extends NCreature {
  IsInsideTree() { return !this.$freed && NCombatRoom.Instance?.GetCreatureNodeIncludingDying(this.creature) === this; }
  IsNodeReady() { return this.IsInsideTree(); }
  groupDeath = false;
  Scale = new $.Vector2(1, 1);
  QueueFree() {
    this.detach();
    const room = NCombatRoom.Instance;
    if (room?.removingNodes.get(this.creature) === this) {
      room.removing.delete(this.creature);
      room.removingNodes.delete(this.creature);
    }
    invalidate();
  }
  anims: string[] = [];
  flash = 0;
  IsFocused = false;
  /** The creature's DOM overlay (ui/creature-ui.tsx CreatureOverlay): Controls under the node (NSovereignBladeVfx's %Hitbox) go in it. */
  overlay: HTMLElement | null = null;
  /** NSelectionReticle.IsSelected (the four corner brackets around the hitbox). */
  reticle = false;
  private multi = false;
  /** _EnterTree: the creature's power events, its powers' Flashed (and their NPower's events), CombatEnded. */
  private readonly loops = new Map<string, () => void>();
  StartSfxLoop(name: string, param = 'loop', stop = 1) {
    if (this.loops.has(name)) return;
    this.loops.set(name, audio.playCreatureLoop(name, param, stop));
  }
  StopSfxLoop(name: string) {
    const loop = this.loops.get(name);
    if (!loop) return;
    loop();
    this.loops.delete(name);
  }
  private pendingTracks: ((sp: any) => void)[] = [];
  private onTrack(f: (sp: any) => void) {
    const sp = activeStage?.actors.get(this.creature)?.spine;
    if (sp) f(sp); else this.pendingTracks.push(f);
  }
  bindTracks(sp: any) { for (const f of this.pendingTracks.splice(0)) f(sp); }
  get SpineAnimation() {
    const sp = activeStage?.actors.get(this.creature)?.spine;
    const tracks = {
      GetAnimationState: (): any => tracks,
      IsValid: !!sp,
      SetAnimation: (name: string, loop = true, track = 0) => this.onTrack(s => s.state.setAnimation(track, name, loop)),
      AddAnimation: (name: string, delay = 0, loop = true, track = 0) => this.onTrack(s => s.state.addAnimation(track, name, loop, delay)),
      GetCurrentTrack: (track = 0) => {
        const e = sp?.state.getCurrent(track);
        return e && { GetAnimationName: () => e.animation?.name, SetTrackTime: (v: number) => { e.trackTime = v; },
          SetTimeScale: (v: number) => { e.timeScale = v; }, Dispose() {} };
      },
    };
    return tracks;
  }
  phobiaTexture: string | null = null;
  get phobia() { return !!(spineIndex[visualsKey(this.creature)]?.phobia && G.SaveManager.Instance.PrefsSave.PhobiaMode); }
  bodyFlip = 1;
  formFacing = 1;
  get Body() { return this.Visuals.GetCurrentBody(); }
  constructor(public creature: any) {
    super();
    const visuals = this.Visuals;
    Object.defineProperty(visuals, 'Scale', {get: () => new $.Vector2(this.VisScale, this.VisScale), configurable:true});
    visuals.IsPlayingIdleAnimation = () => {
      const name = activeStage?.actors.get(creature)?.spine?.state.getCurrent(0)?.animation?.name;
      return name === 'idle_loop' || name === 'low_health_loop';
    };
    Object.defineProperty(visuals, 'IsUsingPhobiaModeBody', { get: () => this.phobia });
    const body = visuals.GetCurrentBody();
    Object.defineProperty(body, 'Texture', {set: (tex: any) => { this.phobiaTexture = tex?.ResourcePath ?? null; }});
    Object.defineProperty(body, 'Scale', {configurable:true, get: () => {
      const scale = activeStage?.actors.get(creature)?.spine?.scale;
      const scene = spineIndex[visualsKey(creature)];
      return new $.Vector2(this.bodyFlip * (scale?.x ?? scene?.scale?.[0] ?? 1), scale?.y ?? scene?.scale?.[1] ?? 1);
    }, set: (v: any) => { this.bodyFlip = Math.sign(v.X * (spineIndex[visualsKey(creature)]?.scale?.[0] ?? 1)) || 1; }});
    const holder = visuals.FormVfxHolder;
    if (holder) Object.defineProperty(holder, 'Scale', { configurable: true,
      get: () => new $.Vector2(this.formFacing, 1), set: (v: any) => { this.formFacing = Math.sign(v.X) || 1; } });
    visuals.GetCurrentBody = () => body;
    this.interactionAllowedBecauseAlive = !creature.IsDead;
    this.refreshInteractability(true);
    creature.PowerIncreased = $.dcombine(creature.PowerIncreased, this.onPowerIncreased);
    creature.PowerApplied = $.dcombine(creature.PowerApplied, this.onPowerApplied);
    creature.PowerRemoved = $.dcombine(creature.PowerRemoved, this.onPowerRemoved);
    for (const p of list(creature.Powers)) this.subscribeToPower(p);
    const cm = G.CombatManager.Instance;
    cm.CombatEnded = $.dcombine(cm.CombatEnded, this.onCombatEnded);
    cm.StateTracker.CombatStateChanged = $.dcombine(cm.StateTracker.CombatStateChanged, this.onCombatStateChanged);
  }
  /** _ExitTree (the combat room is going away, or the removed node is freed): stop listening (players outlive the room). */
  detach() {
    if (this.$freed) return;
    this.$freed = true;
    for (const name of this.loops.keys()) this.StopSfxLoop(name);
    this.pendingTracks = [];
    for (const child of [...(this.$kids ?? [])]) child.QueueFree?.();
    this.$stolenCardMarker?.QueueFree();
    this.orbView?.detach();
    const c = this.creature, cm = G.CombatManager.Instance;
    c.PowerIncreased = $.dremove(c.PowerIncreased, this.onPowerIncreased);
    c.PowerApplied = $.dremove(c.PowerApplied, this.onPowerApplied);
    c.PowerRemoved = $.dremove(c.PowerRemoved, this.onPowerRemoved);
    for (const p of [...this.powerSubs.keys()]) this.unsubscribeFromPower(p);
    cm.CombatEnded = $.dremove(cm.CombatEnded, this.onCombatEnded);
    cm.StateTracker.CombatStateChanged = $.dremove(cm.StateTracker.CombatStateChanged, this.onCombatStateChanged);
  }
  /** NCreature.OnPowerIncreased: NPowerAppliedVfx and the buff / debuff sound; a debuff shakes the body (AnimShake). */
  shakeAt = 0;
  AnimShake() {
    const now = performance.now();
    if (now - this.shakeAt < 1000 || activeStage?.actors.get(this.creature)?.spine?.state.getCurrent(0)?.animation?.name === 'hurt') return;
    this.shakeAt = now;
  }
  private onPowerIncreased = (power: any, amount: number, silent: boolean) => {
    if (silent || !G.CombatManager.Instance.IsInProgress) return;
    const buff = safeGet(() => power.GetTypeForAmount(amount) === G.PowerType.Buff, true);
    if (power.ShouldPlayVfx && !G.TestMode.IsOn) {
      const p = this.VfxSpawnPosition;
      addPowerPop({ kind: 'applied', x: p.X, y: p.Y, icon: bigIcon(power), title: safeGet(() => power.Title.GetFormattedText(), ''), buff }, 1300);
      audio.playOneShot(buff ? 'event:/sfx/buff' : 'event:/sfx/debuff');
    }
    if (safeGet(() => power.GetTypeForAmount(power.Amount) === G.PowerType.Debuff, false)) this.AnimShake();
  };
  // ---------------------------------------------- powers: NCreature's Flashed / PowerRemoved VFX, NPower's own events
  /** NPower.FlashPower (its one-shot PowerFlash particle, 1 s: a new flash waits for the running one) and pulse, per power. */
  iconFlash = new Map<any, number>();
  pulsing = new Set<any>();
  private powerSubs = new Map<any, { flashed: () => void; amount: () => void; on: () => void; off: () => void }>();
  private onPowerApplied = (p: any) => this.subscribeToPower(p);
  private subscribeToPower(p: any) {
    if (this.powerSubs.has(p)) return;
    const s = {
      flashed: () => { this.flashIcon(p); this.onPowerFlashed(p); },
      amount: () => this.flashIcon(p),
      on: () => { this.pulsing.add(p); invalidate(); },
      off: () => { this.pulsing.delete(p); invalidate(); },
    };
    this.powerSubs.set(p, s);
    p.Flashed = $.dcombine(p.Flashed, s.flashed);
    p.DisplayAmountChanged = $.dcombine(p.DisplayAmountChanged, s.amount);
    p.PulsingStarted = $.dcombine(p.PulsingStarted, s.on);
    p.PulsingStopped = $.dcombine(p.PulsingStopped, s.off);
  }
  private unsubscribeFromPower(p: any) {
    const s = this.powerSubs.get(p);
    if (!s) return;
    this.powerSubs.delete(p);
    p.Flashed = $.dremove(p.Flashed, s.flashed);
    p.DisplayAmountChanged = $.dremove(p.DisplayAmountChanged, s.amount);
    p.PulsingStarted = $.dremove(p.PulsingStarted, s.on);
    p.PulsingStopped = $.dremove(p.PulsingStopped, s.off);
  }
  private flashIcon(p: any) {
    const now = performance.now();
    if (now - (this.iconFlash.get(p) ?? -1e9) < 1000) return;
    this.iconFlash.set(p, now);
    invalidate();
  }
  /** OnPowerFlashed → NPowerFlashVfx at VfxSpawnPosition (powers that play VFX). */
  private onPowerFlashed(p: any) {
    if (G.TestMode.IsOn || !safeGet(() => p.ShouldPlayVfx, false)) return;
    const at = this.VfxSpawnPosition;
    addPowerPop({ kind: 'flash', x: at.X, y: at.Y, icon: bigIcon(p), title: '', buff: true }, 1050);
  }
  /** OnPowerRemoved → NPowerRemovedVfx ("Wears Off") at the top of the hitbox; NPower stops listening. */
  private onPowerRemoved = (p: any) => {
    if (!G.TestMode.IsOn && safeGet(() => p.ShouldPlayVfx, false)) {
      const at = this.GetTopOfHitbox();
      const wears = safeGet(() => new G.LocString().$ctor_LocString('vfx', 'POWER_WEARS_OFF').GetRawText(), '');
      addPowerPop({ kind: 'removed', x: at.X, y: at.Y, icon: bigIcon(p), title: safeGet(() => p.Title.GetFormattedText(), ''), buff: true, sub: wears }, 1750);
    }
    this.unsubscribeFromPower(p);
    this.pulsing.delete(p);
  };
  get Entity() { return this.creature; }
  // ---------------------------------------------- focus and hover tips
  /** NCreature.OnFocus: the nameplate; while targeting the target manager takes the hover, else the creature's tips
   *  (re-shown on every combat-state change until unfocused). */
  OnFocus() {
    if (this.IsFocused) return;
    this.IsFocused = true;
    invalidate();
    if (targetManager.IsInSelection) { targetManager.OnNodeHovered(this); return; }
    this.ShowHoverTips(this.creature.HoverTips);
    this.tipSubs.add(this.showCreatureTips);
  }
  OnUnfocus() {
    this.IsFocused = false;
    this.HideSingleSelectReticle();
    invalidate();
    targetManager.OnNodeUnhovered(this);
    this.tipSubs.delete(this.showCreatureTips);
    this.HideHoverTips();
  }
  /** NCreature.OnTargetingStarted: a focused creature becomes the hovered target; its tips go. */
  OnTargetingStarted() {
    if (!this.IsFocused) return;
    targetManager.OnNodeHovered(this);
    this.tipSubs.delete(this.showCreatureTips);
    this.HideHoverTips();
  }
  /** CombatStateChanged subscribers: ShowCreatureHoverTips (OnFocus) and NPower.ShowPowerHoverTips (a hovered power). */
  tipSubs = new Set<() => void>();
  private showCreatureTips = () => { if (this.creature.CombatState != null) this.ShowHoverTips(this.creature.HoverTips); };
  private onCombatStateChanged = () => {
    // NTargetManager.StartTargeting → OnTargetingStarted (the web target manager does not call it)
    if (targetManager.IsInSelection && this.tipSubs.has(this.showCreatureTips)) this.OnTargetingStarted();
    for (const f of [...this.tipSubs]) f();
  };
  /** ShowHoverTips: not during a card play; the set is owned by the hitbox, aligned by GetHoverTipAlignment. */
  ShowHoverTips(tips: any) {
    if (safeGet(() => NCombatRoom.Instance.Ui.Hand.InCardPlay, false)) return;
    this.HideHoverTips();
    const s = this.slot;
    if (!s) return;
    setTips(hoverTipsOf({ HoverTips: tips }), { kind: 'align', rect: [s.x + s.bl, s.y + s.bt, s.w, s.h], align: s.x > 960 ? 'left' : 'right' });
  }
  HideHoverTips() { setTip(null); }
  ShowMultiselectReticle() { this.multi = true; this.ShowSingleSelectReticle(); }
  HideMultiselectReticle() { this.multi = false; this.HideSingleSelectReticle(); }
  ShowSingleSelectReticle() { if (!this.reticle) { this.reticle = true; invalidate(); } }
  HideSingleSelectReticle() { if (!this.multi && this.reticle) { this.reticle = false; invalidate(); } }
  /** NCreature.OrbManager: players only (ui/orbs.tsx). */
  private orbView: OrbManagerView | null = null;
  Modulate = new $.Color(1,1,1,1);
  CreateTween() { return this.tween(); }
  get OrbManager() { return this.creature.IsPlayer ? (this.orbView ??= new OrbManagerView(this.creature)) : null; }
  /** NCreature.IsInteractable combines the model, ownership, scripted lock and death. */
  IsInteractable = true;
  /** Hitbox.MouseFilter: Stop, or Ignore once AnimDie starts / while not interactable (a mouse over it then leaves). */
  HitboxOn = true;
  private setHitbox(on: boolean) {
    this.HitboxOn = on;
    if (!on && this.IsFocused) this.OnUnfocus();
    invalidate();
  }
  private interactionAllowed = true;
  private interactionAllowedBecauseAlive = true;
  stateDisplayVisible = true;
  stateOpacity = 1;
  private displayTween: any;
  AnimateOutStateDisplay() {
    this.displayTween?.Kill();
    if (G.SaveManager.Instance.PrefsSave.FastMode === G.FastModeType.Instant) {
      this.stateOpacity = 0; invalidate(); return null;
    }
    const t = this.displayTween = this.tween();
    t.TweenMethod((v: number) => { this.stateOpacity = v; invalidate(); }, this.stateOpacity, 0, .5).SetDelay(.5).SetEase(1).SetTrans(4);
    return t;
  }
  SetIsInteractable(on: boolean, immediate: boolean) {
    this.interactionAllowed = on;
    this.refreshInteractability(immediate);
  }
  DisableInteractionForDeath() {
    this.interactionAllowedBecauseAlive = false;
    this.refreshInteractability(false);
  }
  private refreshInteractability(immediate: boolean) {
    const c = this.creature;
    this.IsInteractable = this.interactionAllowed && this.interactionAllowedBecauseAlive && c.Monster?.IsInteractable !== false &&
      (!c.IsPet || G.LocalContext.IsMe$Player(c.PetOwner));
    if (immediate) this.stateDisplayVisible = this.IsInteractable;
    this.setHitbox(this.IsInteractable);
  }
  /** NHealthBar._blockTrackingCreature (OstyCmd: Osty's bar shows its summoner's block as its own). */
  blockTracking: any = null;
  TrackBlockStatus(c: any) { this.blockTracking = c; invalidate(); }
  get slot() { const cs = NCombatRoom.Instance?.combatState; return cs ? layoutCreatures(cs).get(this.creature) : null; }
  get Position() {
    const local = this.slot?.local;
    return new $.Vector2(local?.[0] ?? 0, local?.[1] ?? 0);
  }
  /** The creature's feet (NCreature's origin). */
  get GlobalPosition() { const s = this.slot; return s ? new $.Vector2(s.x, s.y) : new $.Vector2(960, 540); }
  /** Moves the rule layer makes (SandpitPower drags creatures toward The Insatiable): kept as a screen offset on top of
   *  the room layout (render/stage.ts withNodeState adds it). */
  PosOffset = { X: 0, Y: 0 };
  set GlobalPosition(v: any) {
    const s = this.slot;
    if (!s) return;
    this.PosOffset = { X: this.PosOffset.X + (v.X - s.x), Y: this.PosOffset.Y + (v.Y - s.y) };
    invalidate();
  }
  /** GetBottomOfHitbox / GetTopOfHitbox: the hitbox (the visuals' bounds) centre bottom / top. */
  GetBottomOfHitbox() { const s = this.slot; return s ? new $.Vector2(s.x + s.bl + s.w / 2, s.y + s.bt + s.h) : new $.Vector2(960, 540); }
  GetTopOfHitbox() { const s = this.slot; return s ? new $.Vector2(s.x + s.bl + s.w / 2, s.y + s.bt) : new $.Vector2(960, 540); }
  /** NCreatureVisuals.VfxSpawnPosition (the %CenterPos marker). */
  get VfxSpawnPosition() {
    const cs = NCombatRoom.Instance?.combatState, s = cs ? layoutCreatures(cs).get(this.creature) : null;
    if (!s) return new $.Vector2(960, 540);
    const c = s.center;
    return c ? new $.Vector2(s.x + c[0] * s.s * this.VisScale, s.y + c[1] * s.s * this.VisScale)
      : new $.Vector2(s.x + s.bl + s.w / 2, s.y + s.bt + s.h / 2);
  }
  /** The stage's CreatureAnimator hook once the body has loaded: triggers then run at once, as in NCreature
   *  (animator conditions read the model's state now); before that they queue for the stage. */
  onTrigger: ((t: string) => void) | null = null;
  SetAnimationTrigger(trigger: string) {
    if (this.onTrigger) this.onTrigger(String(trigger));
    else this.anims.push(String(trigger));
    invalidate();
  }
  /** NCreature.StartDeathAnim: the intents freeze; the death sfx and "Dead" trigger (spine bodies); AnimDie hides the
   *  intents of a creature leaving the combat. Returns the die length for AfterDeath. */
  private dying = false;
  StartDeathAnim(shouldRemove = false) {
    for (const n of this.intents) n.frozen = true;
    if (this.dying) return 0;
    // a death animation already running (DoomPower's NDoomVfx, render/vfx-misc) plays instead
    if (this.DeathAnimationTask?.IsCompleted === false) return 0;
    this.dying = true;
    this.DisableInteractionForDeath();
    const m = this.creature.Monster, p = this.creature.Player;
    let a = 0;
    if (spineIndex[`scenes/creature_visuals/${String(p?.Character?.Id?.Entry ?? m?.Id?.Entry ?? '').toLowerCase()}.tscn`]?.spine) {
      if (m?.HasDeathSfx) audio.playOneShot(m.DeathSfx);
      if (p) audio.playOneShot(p.Character.DeathSfx);
      this.SetAnimationTrigger('Dead');
      a = activeStage?.dieLength(this.creature) ?? 0;
    }
    if (shouldRemove) this.AnimHideIntent();
    if (m?.HasDeathAnimLengthOverride) return m.DeathAnimLengthOverride;
    return Math.min(a, 30);
  }
  /** NCreature.StartReviveAnim: the animator's Revive (or, for players, AnimTempRevive); the UI comes back (CSS). */
  StartReviveAnim() {
    this.dying = false;
    this.interactionAllowedBecauseAlive = true;
    this.displayTween?.Kill(); this.stateOpacity = 1;
    this.SetAnimationTrigger('Revive');
    this.refreshInteractability(true);
  }
  // ---------------------------------------------- IntentContainer
  /** The NIntent children, IntentContainer.Modulate.a (creature.tscn: 0) and the element that shows it. */
  intents: IntentNode[] = [];
  pose?: {intentPos: number[]};
  intentScale = 1;
  /** %Bounds resolves to the unique root control even when the argument is a pose container. */
  updateBounds(group?: string) {
    this.pose = group ? spineIndex[visualsKey(this.creature)]?.poses?.[group] : undefined;
    this.BoundsScale = this.VisScale / this.tempScale;
    this.intentScale = this.VisScale;
    invalidate();
  }
  IntentA = 0;
  intentEl: HTMLElement | null = null;
  private intentFadeTween: any = null;
  private paintIntents = () => { if (this.intentEl) this.intentEl.style.opacity = String(this.IntentA); };
  /** UpdateIntent: NextMove's intents into the NIntent children (reused in order, unfrozen; new ones bob from
   *  GetHashCode / 100 + i · 0.3; extra ones freed). */
  UpdateIntent(targets: any) {
    const intents = list(this.creature.Monster.NextMove.Intents), ts = list(targets);
    const base = Math.random() * 2 * Math.PI; // ponytail: GetHashCode() / 100 is an arbitrary per-node phase
    this.intents = intents.map((intent: any, i: number) => {
      const n: IntentNode = this.intents[i] ?? { intent, targets: ts, frozen: false, offset: base + i * 0.3, perform: 0 };
      n.intent = intent; n.targets = ts; n.frozen = false;
      return n;
    });
    invalidate();
    return $.Task.CompletedTask;
  }
  /** RefreshIntents: UpdateIntent for the players, then RevealIntents (transparent, 1 s fade in after 0–0.3 s). */
  RefreshIntents() {
    this.UpdateIntent(list(this.creature.CombatState.Players).map((p: any) => p.Creature));
    this.IntentA = 0;
    this.paintIntents();
    this.fadeIntents(1, 1, G.Rng.Chaotic.NextFloat$2(0, 0.3));
    return $.Task.CompletedTask;
  }
  /** PerformIntent: each intent's particle burst, frozen; the row fades out (0.5 s after 0.4 s) while the turn waits. */
  PerformIntent() {
    const now = performance.now();
    for (const n of this.intents) { n.perform = now; n.frozen = true; }
    invalidate();
    if (isInstant()) { this.IntentA = 0; this.paintIntents(); return $.Task.CompletedTask; }
    this.AnimHideIntent(0.4);
    return G.Cmd.CustomScaledWait(0.25, 0.4);
  }
  AnimHideIntent(delay = 0) { this.fadeIntents(0, 0.5, delay); }
  private fadeIntents(to: number, dur: number, delay: number) {
    this.intentFadeTween?.Kill();
    const t = (this.intentFadeTween = new $.WebTween().SetParallel());
    const tw = t.TweenProperty(this, 'intent_a', to, dur);
    if (delay > 0) tw.SetDelay(delay);
    $.onFrame(() => { this.paintIntents(); return t.IsValid(); });
    t.whenFinished(this.paintIntents);
  }
  /** OnCombatEnded: AnimHideIntent (the orbs are cleared by the bridge's CombatEnded handler). */
  private onCombatEnded = () => this.AnimHideIntent();
  get HasSpineAnimation() { return true; }

  // ---------------------------------------------- NCreature.ScaleTo / SetDefaultScaleTo / ScaleAndPositionOsty / SetScaleAndHue
  /** Visuals.Scale, NCreatureVisuals.DefaultScale and the hsv hue RandomizeEnemyScalesAndHues gives the body. */
  VisScale = 1;
  DefaultScale = 1;
  Hue = 0;
  /** UpdateBounds: the hitbox follows Bounds × Visuals.Scale / _tempScale (after ScaleAndPositionOsty and SetScaleAndHue). */
  BoundsScale = 1;
  /** Osty's offset lerp weight (GetOstyOffsetFromPlayer: MaxHp / 150), tweened with its position. */
  OstyK: number | null = null;
  private tempScale = 1;
  private scaleTween: any = null;
  private tween() { const t = new $.WebTween(); $.onFrame(() => { invalidate(); return t.IsValid(); }); return t; }
  ScaleTo(size: number, duration: number) {
    if (this.creature.IsMonster && !safeGet(() => this.creature.Monster.CanChangeScale, true)) return;
    this.tempScale = size;
    this.scaleTween?.Kill();
    (this.scaleTween = this.tween()).TweenProperty(this, 'vis_scale', size * this.DefaultScale, duration).SetEase(2).SetTrans(1);
  }
  SetDefaultScaleTo(size: number, duration: number) {
    if (this.creature.IsMonster && !safeGet(() => this.creature.Monster.CanChangeScale, true)) return;
    this.DefaultScale = size;
    this.ScaleTo(this.tempScale, duration);
  }
  /** Osty.ScaleRange (1, 2) by health / 150; the local player's Osty also moves to its owner + GetOstyOffsetFromPlayer. */
  ScaleAndPositionOsty(ostyHealth: number, duration: number) {
    const k = (v: number) => Math.min(Math.max(v / 150, 0), 1);
    const t = (this.scaleTween = this.tween());
    t.TweenProperty(this, 'vis_scale', (1 + k(ostyHealth)) * this.DefaultScale, duration).SetEase(2).SetTrans(1);
    if (safeGet(() => G.LocalContext.IsMe$Player(this.creature.PetOwner), false)) {
      this.OstyK ??= k(this.creature.MaxHp);
      t.Parallel().TweenProperty(this, 'osty_k', k(this.creature.MaxHp), duration);
    }
    t.TweenCallback(() => this.updateBounds());
  }
  SetScaleAndHue(scale: number, hue: number) {
    this.DefaultScale = scale;
    this.VisScale = scale;
    this.Hue = hue;
    this.updateBounds();
  }
}

export class CombatRoomView extends NCombatRoom {
  kind = 'combat';
  /** NCreatureStateDisplay: creatures present in the room's first second animate in after a delay. */
  createdAt = performance.now();
  creatures = new Map<any, CreatureView>();
  private nodes = createCombatNodes();
  BackCombatVfxContainer = new ContainerNode();
  IsInsideTree() { return NCombatRoom.Instance === this; }
  crab: KaiserCrabView | null = null;
  constructor(public room: any, public mode: number) {
    super();
    if (room.Encounter instanceof G.KaiserCrabBoss) {
      this.crab = new KaiserCrabView();
      this.Background.GetNode = (_type: any, path: string) => path === '%KaiserCrab' ? this.crab : null;
    }
    // a raw scene instance added to CombatVfxContainer (PackedScene.Instantiate stamps its SceneFilePath:
    // DecimillipedeSegment's rocks) plays there like VfxCmd.PlayVfx once its GlobalPosition is set
    const vfx = this.nodes.vfx, add = vfx.AddChild.bind(vfx);
    vfx.AddChild = (c: any) => {
      const path = c && !('$kids' in c) ? c.SceneFilePath : null;
      if (!path) { add(c); return; }
      let at = new $.Vector2(0, 0);
      Object.defineProperty(c, 'GlobalPosition', { configurable: true, get: () => at, set: (v: any) => { at = v; if (!G.TestMode.IsOn) playCombatVfx(path, v.X, v.Y); } });
    };
    // _Ready: CreateAllyNodes, and CreateEnemyNodes unless the combat is already finished (events look them up at once)
    for (const c of list(safeGet(() => room.Allies, []))) this.AddCreature(c);
    if (mode !== G.CombatRoomMode.FinishedCombat) {
      for (const c of list(safeGet(() => room.Enemies, []))) this.AddCreature(c);
      this.randomizeEnemyScalesAndHues();
    }
  }
  /** RandomizeEnemyScalesAndHues: several enemies of one type get 1 + (their HP roll) × 10–15 % scale and a random hue. */
  private randomizeEnemyScalesAndHues() {
    const groups = new Map<any, CreatureView[]>();
    for (const v of this.creatures.values()) {
      const m = v.creature.Monster;
      if (v.creature.Side === G.CombatSide.Player || !m) continue;
      const g = groups.get(m.constructor) ?? [];
      g.push(v);
      groups.set(m.constructor, g);
    }
    for (const g of groups.values()) {
      if (g.length === 1) continue;
      for (const v of g) {
        const m = v.creature.Monster, hp = Number(v.creature.MonsterMaxHpBeforeModification);
        const roll = m.MaxInitialHp !== m.MinInitialHp ? ((hp - m.MinInitialHp) / (m.MaxInitialHp - m.MinInitialHp) - 0.5) * 2 : 0;
        const b = spineIndex[visualsKey(v.creature)]?.bounds ?? [0, 0, 240, 280];
        const amount = Math.min(Math.max((Math.max(b[2], b[3]) - 250) / (100 - 250), 0), 1);
        v.SetScaleAndHue(1 + Math.min(Math.max(roll, 0), 1) * (0.1 + (0.15 - 0.1) * amount), G.Rng.Chaotic.NextFloat$1(0.05));
      }
    }
  }
  /** NCombatUi: hand, play queue, play container and the piles' positions. */
  get Ui(): CombatUiView { return this.nodes.ui; }
  /** Flying cards and their trails pass under the combat UI. */
  get CombatVfxContainer(): ContainerNode { return this.nodes.vfx; }
  dispose() { this.crab?.dispose(); this.nodes.ui.destroy(); this.nodes.vfx.QueueFree(); this.BackCombatVfxContainer.QueueFree(); for (const v of [...this.creatures.values(), ...this.removingNodes.values()]) v.detach(); }
  // a CombatRoom, or (combat-layout events) an ICombatRoomVisuals with just Encounter/Allies/Enemies/Act
  get combatState() { return this.room?.CombatState ?? this.room; }
  GetCreatureNode(c: any) { return this.creatures.get(c) ?? null; }
  get RemovingCreatureNodes() { return [...this.removingNodes.values()].filter(node => !node.$freed); }
  GetCreatureNodeIncludingDying(c: any) { return this.GetCreatureNode(c) ?? this.removingNodes.get(c) ?? null; }
  get CreatureNodes() { return [...this.creatures.values()]; }
  AddCreature(c: any) {
    if (this.creatures.has(c)) return;
    const node = new CreatureView(c);
    this.creatures.set(c, node);
    if (G.TestMode.IsOff && c.Monster instanceof G.Osty && G.LocalContext.IsMe$Player(c.PetOwner))
      node.ScaleAndPositionOsty(c.MaxHp, 0);
    invalidate();
  }
  /** NCombatRoom.RemoveCreatureNode: the node moves to _removingCreatureNodes (kept, where it stood) until AnimDie ends. */
  removing = new Map<any, any>();
  removingNodes = new Map<any, CreatureView>();
  RemoveCreatureNode(v: any) {
    for (const [k, x] of this.creatures) if (x === v) {
      const slot = layoutCreatures(this.combatState).get(k);
      if (slot) { this.removing.set(k, slot); this.removingNodes.set(k, x); }
      this.creatures.delete(k);
    }
    invalidate();
  }
  TransitionToActiveCombat(room: any) {
    // Combat-layout events reuse their creature nodes, but now need the full combat state and playable UI.
    this.room = room;
    this.mode = G.CombatRoomMode.ActiveCombat;
    NRun.Instance.SetCurrentRoom(this);
  }
  ShakeOstyIfDead(owner: any) {
    const v = this.CreatureNodes.find(n => n.Entity.Monster instanceof G.Osty && n.Entity.PetOwner === owner);
    v?.AnimShake();
  }
  SetUpBackground() {}
  /** NCombatRoom.PlaySplashVfx: NSplashVfx (tinted droplets + splash) at the target's feet and NLiquidOverlayVfx (the
   *  tinted liquid over the body, render/vfx-misc). */
  PlaySplashVfx(target: any, tint: any) {
    const n = this.GetCreatureNode(target);
    if (!n || G.TestMode.IsOn) return;
    const p = n.GetBottomOfHitbox();
    G.GodotTreeExtensions.AddChildSafely(this.CombatVfxContainer, N('Vfx.NSplashVfx').Create(p, tint));
    G.GodotTreeExtensions.AddChildSafely(this.CombatVfxContainer, N('Vfx.NLiquidOverlayVfx').Create(target, tint));
  }
}
creatureViewsRef.get = () => (NCombatRoom.Instance instanceof CombatRoomView ? NCombatRoom.Instance.CreatureNodes : []);
NCombatRoom.Create = (room: any, mode: number) => {
  NCombatRoom.Instance?.dispose?.();
  const v = new CombatRoomView(room, mode);
  NCombatRoom.Instance = v;
  return v;
};
NCombatRoom.GenerateBackgroundRngForCurrentPoint = (rs: any) => roomBackgroundRng(G, rs);
