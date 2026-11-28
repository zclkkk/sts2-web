import { N, $, list, G } from '../game';
import { spineIndex } from '../assets';
import { visualsKey, activeStage } from '../render/stage';
import { invalidate } from '../store';
import { safeGet } from '../bridge/support';
import { spawnCombatBanner } from '../ui/banners';
import { fracX } from '../view';
import { loc } from '../i18n';
import { playCombatVfx, playItemThrow } from '../render/cardfx';
import { impaleArrow } from '../render/impaled-arrow';

const NCombatRoom = N('Rooms.NCombatRoom');

// ------------------------------------------------------------------ speech bubbles (NSpeechBubbleVfx / TalkCmd)
export interface Bubble { outAt?: number; id: number; c: any; pos: [number, number] | null; text: string; thought?: boolean; secs?: number | null; color?: number[]; side?: number }
export const bubbles: Bubble[] = [];
let bubbleId = 0;
/**
 * NSpeechBubbleVfx / NThoughtBubbleVfx.GetCreatureSpeechPosition (taken once, at Create): the visuals' TalkPos, else
 * VfxSpawnPosition moved up ¾ of half the hitbox and out ¾ of its width to the speaker's front (Hitbox.Size is local).
 */
function speechPosition(speaker: any): [number, number] | null {
  const node = NCombatRoom.Instance?.GetCreatureNode?.(speaker), s = node?.slot;
  if (!node || !s) return null;
  const tp = spineIndex[visualsKey(speaker)]?.talkPos;
  if (tp) return [s.x + tp[0] * s.s, s.y + tp[1] * s.s];
  const p = node.VfxSpawnPosition, w = s.w / s.s, h = s.h / s.s;
  return [p.X + (speaker.Side === G.CombatSide.Player ? 1 : -1) * w * 0.75, p.Y - h * 0.5 * 0.75];
}
const NSpeechBubbleVfx = N('Vfx.NSpeechBubbleVfx');
// Create(text, speaker, seconds, color) | Create(text, side, globalPosition, seconds, color)
NSpeechBubbleVfx.Create = function (text: string, a: any, b: any, c?: any) {
  const bySpeaker = a && typeof a === 'object' && 'CurrentHp' in a;
  const id = ++bubbleId;
  const secs = Number(bySpeaker ? b : c);
  // DialogueSide (None 0, Left 1, Right 2): a speaker's from its combat side; Right opens to the anchor's left
  const side = bySpeaker ? (a.Side === G.CombatSide.Player ? 1 : 2) : Number(a);
  // VfxColor presets on the bubble's hsv shader (h, s, v)
  const vc = bySpeaker ? c : arguments[4];
  const color = ({ 0: [0.48, 2, 0.5], 1: [0.8, 1.5, 0.6], 2: [0.05, 1.3, 0.55], 3: [0.3, 0.6, 0.5], 4: [1, 0.25, 0.3] } as Record<number, number[]>)[vc] ?? [1, 0.9, 0.5];
  const row: Bubble = { id, c: bySpeaker ? a : null, pos: bySpeaker ? speechPosition(a) : [b?.X ?? 960, b?.Y ?? 400], text: String(text ?? ''), secs, color, side };
  bubbles.push(row);
  invalidate();
  const remove = () => { const i = bubbles.findIndex((x) => x.id === id); if (i >= 0) { bubbles.splice(i, 1); invalidate(); } };
  // bubble in (0.5 s), hold max(seconds − 1, 1), fade out (0.4 s)
  const duration = (0.5 + Math.max(secs - 1, 1) + 0.4) * 1000;
  // VfxDuration.Forever is larger than the browser's maximum timer delay.
  const natural = duration <= 0x7fffffff ? setTimeout(remove, duration) : undefined;
  const node = $.dummy(NSpeechBubbleVfx);
  node.SecondsToDisplay = secs;
  let fade: Promise<void> | undefined;
  node.AnimOut = () => {
    if (!fade) {
      clearTimeout(natural);
      row.outAt = performance.now();
      fade = new Promise(resolve => setTimeout(() => { remove(); resolve(); }, 400));
    }
    return $.toTask(fade);
  };
  return node;
};

/**
 * NThoughtBubbleVfx.Create(text, speaker, seconds): ThinkCmd lines and "can't play" reasons over the speaker (DialogueSide
 * Left for players, Right for enemies). It waits max(seconds, 1) from its start, then GoAway fades it (0.4 s) and frees it.
 */
const NThoughtBubbleVfx = N('Vfx.NThoughtBubbleVfx');
NThoughtBubbleVfx.Create = (text: any, speaker: any, seconds: any) => {
  if (G.TestMode.IsOn || typeof text !== 'string' || !speaker || typeof speaker !== 'object' || !('CurrentHp' in speaker)) return null;
  const id = ++bubbleId;
  const secs = seconds == null ? null : Number(seconds);
  bubbles.push({ id, c: speaker, pos: speechPosition(speaker), text, thought: true, secs, side: speaker.Side === G.CombatSide.Player ? 1 : 2 });
  invalidate();
  if (secs != null) setTimeout(() => { const i = bubbles.findIndex((x) => x.id === id); if (i >= 0) { bubbles.splice(i, 1); invalidate(); } }, (Math.max(secs, 1) + 0.4) * 1000);
  return null; // shown directly; CombatVfxContainer.AddChildSafely(null) is a no-op
};

// ------------------------------------------------------------------ floating numbers (NDamageNumVfx / NHealNumVfx)
/**
 * Power VFX in CombatVfxContainer (ui/creature-ui.tsx PowerPop): NPowerAppliedVfx (icon + name, 'applied'),
 * NPowerFlashVfx (the big icon, 'flash') and NPowerRemovedVfx ("Wears Off", 'removed'); freed after `ms`.
 */
export interface PowerPopData { id: number; kind: 'applied' | 'flash' | 'removed'; x: number; y: number; icon: string | null; title: string; buff: boolean; sub?: string }
export const powerPops: PowerPopData[] = [];
export function addPowerPop(p: Omit<PowerPopData, 'id'>, ms: number) {
  const id = ++floaterId;
  powerPops.push({ id, ...p });
  invalidate();
  setTimeout(() => { const i = powerPops.findIndex((f) => f.id === id); if (i >= 0) powerPops.splice(i, 1); invalidate(); }, ms);
}
/** PowerModel.BigIcon (ResolvedBigIconPath: the power's big icon, its beta art or missing_power). */
export const bigIcon = (power: any): string | null => safeGet(() => power.ResolvedBigIconPath, null);
/** NDamageNumVfx / NHealNumVfx / NDamageBlockedVfx at their global spawn position (_Ready takes it once). */
export const floaters: { id: number; x: number; y: number; text: string; kind: 'dmg' | 'heal' | 'blocked'; c?: any }[] = [];

/** NCombatStartBanner / NPlayerTurnBanner / NEnemyTurnBanner: a title across the screen for a moment. */
const fmtLoc = (ls: any) => { try { return ls?.GetFormattedText?.() ?? String(ls ?? ''); } catch { return ''; } };
// NCombatStartBanner / NPlayerTurnBanner / NEnemyTurnBanner: drawn by ui/banners.tsx
const bannerNode = (path: string, show: (...a: any[]) => void) => { const T = N(path); T.Create = (...a: any[]) => { show(...a); return $.dummy(T); }; };
bannerNode('Combat.NCombatStartBanner', () => spawnCombatBanner('start'));
bannerNode('Combat.NEnemyTurnBanner', () => spawnCombatBanner('enemy'));
bannerNode('Combat.NPlayerTurnBanner', (round: number) => spawnCombatBanner('player', round));
let floaterId = 0;
function floatText(x: number, y: number, text: string, kind: 'dmg' | 'heal' | 'blocked') {
  const id = ++floaterId;
  floaters.push({ id, x, y, text, kind });
  invalidate();
  setTimeout(() => { const i = floaters.findIndex((f) => f.id === id); if (i >= 0) floaters.splice(i, 1); invalidate(); }, 2100);
}
const creatureNode = (c: any) => NCombatRoom.Instance?.GetCreatureNode?.(c) ?? null;
const NDamageNumVfx = N('Vfx.NDamageNumVfx');
const NHealNumVfx = N('Vfx.NHealNumVfx');
/**
 * NDamageNumVfx.Create(target, DamageResult): unblocked + overkill (Osty shows no overkill) | (target, damage,
 * requireInteractable = true): at VfxSpawnPosition + (0, −100) ± (10, 5) — a hidden target's number only for the local
 * player, at a quarter of the screen | (globalPosition, damage).
 */
NDamageNumVfx.Create = (a: any, b: any, requireInteractable = true): any => {
  if (a && 'X' in a && !('CurrentHp' in a)) {
    if (G.TestMode.IsOn) return null;
    floatText(a.X, a.Y, String(Math.trunc(Number(b))), 'dmg');
    return $.dummy(NDamageNumVfx);
  }
  const damage = typeof b === 'object' && b ? b.UnblockedDamage + (a.Monster instanceof G.Osty ? 0 : b.OverkillDamage) : Number(b);
  const node = creatureNode(a);
  let pos = new $.Vector2(0, 0);
  if (requireInteractable && (!node || !node.IsInteractable)) {
    if (!G.LocalContext.IsMe$Creature(a)) return null;
    pos = new $.Vector2(fracX(0.25), 540); // a quarter across the screen, half down
  } else if (node) {
    const p = node.VfxSpawnPosition;
    pos = new $.Vector2(p.X + G.Rng.Chaotic.NextFloat$2(-10, 10), p.Y - 100 + G.Rng.Chaotic.NextFloat$2(-5, 5));
  }
  return NDamageNumVfx.Create(pos, damage);
};
/** NHealNumVfx.Create: only over an interactable creature, at VfxSpawnPosition + (0, −100) ± (10, 5). */
NHealNumVfx.Create = (c: any, amount: any) => {
  const node = creatureNode(c);
  if (!node || !node.IsInteractable) return null;
  const p = node.VfxSpawnPosition;
  floatText(p.X + G.Rng.Chaotic.NextFloat$2(-10, 10), p.Y - 100 + G.Rng.Chaotic.NextFloat$2(-5, 5), String(Math.trunc(Number(amount))), 'heal');
  return $.dummy(NHealNumVfx);
};
/** NDamageBlockedVfx: "Blocked" over a fully blocked hit at VfxSpawnPosition ± 20, −40…−60 (interactable creatures). */
const NDamageBlockedVfx = N('Vfx.NDamageBlockedVfx');
NDamageBlockedVfx.Create = (c: any) => {
  const node = creatureNode(c);
  if (G.TestMode.IsOn || !node?.IsInteractable) return null;
  const p = node.VfxSpawnPosition;
  floatText(p.X + G.Rng.Chaotic.NextFloat$2(-20, 20), p.Y + G.Rng.Chaotic.NextFloat$2(-60, -40), loc('vfx', 'BLOCKED'), 'blocked');
  return $.dummy(NDamageBlockedVfx);
};

// ------------------------------------------------------------------ VfxCmd → scenes in CombatVfxContainer (render/cardfx)
// PlayOnCreature(Center) / PlayOnSide / … are the transpiled ones: they end in PlayVfx at a creature node's position.
G.VfxCmd.PlayVfx = (pos: any, path: string) => { if (!G.TestMode.IsOn && NCombatRoom.Instance && path) playCombatVfx(path, pos.X, pos.Y); };
G.VfxCmd.PlayFullScreenInCombat = (path: string) => G.VfxCmd.PlayVfx(new $.Vector2(960, 540), path);
/** NHitSparkVfx / NBlockSparkVfx: the spark scenes at the creature's CenterPos (only while it is interactable). */
const spark = (scene: string) => (target: any, requireInteractable = true) => {
  const n = NCombatRoom.Instance?.GetCreatureNode?.(target);
  if (n && (!requireInteractable || n.IsInteractable)) { const p = n.VfxSpawnPosition; playCombatVfx(scene, p.X, p.Y); }
  return null;
};
N('Vfx.NHitSparkVfx').Create = spark('vfx/hit_spark_vfx');
N('Vfx.NItemThrowVfx').Create = (src: any, dst: any, tex: any, scale: any) => {
  if (!G.TestMode.IsOn) playItemThrow([src.X, src.Y], [dst.X, dst.Y], tex?.ResourcePath ?? null, scale?.X ?? 1);
  return null;
};
N('Vfx.NBlockSparkVfx').Create = (target: any) => spark('vfx/block_spark_vfx')(target);

N('Vfx.NImpaledArrowVfx').Create = (creature: any, slot: any) => {
  if (activeStage && !G.TestMode.IsOn) impaleArrow(activeStage, creature, slot);
  return null; // Both halves are attached to the Pixi actor.
};

/** MelodyCmd attaches these effects to the combat layer and waits for the cue before resuming the card. */
const melodyVfx = (node: any, scene: string, sound: string) => (creature: any) => {
  const view = NCombatRoom.Instance?.GetCreatureNode?.(creature);
  if (!view || G.TestMode.IsOn) return null;
  const { X, Y } = view.GetTopOfHitbox();
  playCombatVfx(scene, X, Y - 50);
  G.SfxCmd.Play$2('event:/sfx/characters/fugitive/fugitive_' + sound);
  return $.dummy(node);
};
const NKiVfx = N('Vfx.NKiVfx'), NChoVfx = N('Vfx.NChoVfx'), NWahVfx = N('Vfx.NWahVfx');
NKiVfx.Create = melodyVfx(NKiVfx, 'vfx/fool/ki_vfx', 'ki');
NChoVfx.Create = melodyVfx(NChoVfx, 'vfx/fool/cho_vfx', 'cho');
NWahVfx.Create = melodyVfx(NWahVfx, 'vfx/fool/wah_vfx', 'wa');
