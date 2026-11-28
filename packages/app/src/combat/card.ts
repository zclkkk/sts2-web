import { N, $, G } from '../game';
import { tween, Web, v2, white } from './nodes';
import { invalidate } from '../store';

export const NCard = N('Cards.NCard');

const TRANSPARENT = () => new $.Color(0, 0, 0, 0);
/** NCardHighlight: the SDF glow's shader width, tweened by AnimShow / AnimHide / AnimFlash. */
export class CardHighlight {
  static playable = [0, 0.957, 0.988, 0.98];
  static gold = [1, 0.784, 0, 0.98];
  static red = [0.83, 0, 0.33, 0.98];
  width = 0;
  color = CardHighlight.playable;
  private tw: any = null;
  private set = (v: number) => { this.width = v; };
  AnimShow() { this.tw?.Kill(); this.tw = tween(); this.tw.TweenMethod(this.set, this.width, 0.075, 0.5).SetEase(1).SetTrans(7); }
  AnimHide() { this.tw?.Kill(); this.tw = tween(); this.tw.TweenMethod(this.set, this.width, 0, 0.5); }
  AnimHideInstantly() { this.tw?.Kill(); this.width = 0; }
  AnimFlash() {
    this.tw?.Kill();
    this.tw = tween();
    this.tw.TweenMethod(this.set, this.width, 0.15, 0.1);
    this.tw.TweenMethod(this.set, 0.15, 0.075, 0.35).SetEase(1).SetTrans(7);
  }
}
let cardIds = 0;
export class CardNodeView extends Web(NCard) {
  id = ++cardIds;
  /** NCard.Body: the card visuals NCardFlyVfx shrinks and darkens. */
  Body = { Scale: v2(1, 1), Modulate: white() };
  CardHighlight = new CardHighlight();
  pileType = G.PileType.None;
  previewMode = 0;
  previewTarget: any = null;
  PlayPileTween: any = null;
  /** SetPretendCardCanBePlayed / SetForceUnpoweredPreview (hand selection prefs). */
  pretend = false;
  unpowered = false;
  /** NCard.EnchantmentTab / EnchantmentVfxOverride: NCardEnchantVfx hides the tab and paints its reveal into `canvas`. */
  EnchantmentTab = { Visible: true };
  EnchantmentVfxOverride = { Visible: false, canvas: null as HTMLCanvasElement | null };
  shine: { white: number; glow: number; scale: number } | null = null;
  exhaust: { offset: number; threshold: number } | null = null;
  get Size() { return v2(0, 0); }
  private readonly lifetime = new $.CancellationTokenSource();
  constructor(model: any) {
    super(); this.Model = model;
    this.$onExit.push(() => { this.lifetime.Cancel(); this.costTween?.Kill(); });
  }
  UpdateVisuals(pile: number, mode: number) { this.pileType = pile; this.previewMode = mode; this.EnchantmentTab.Visible = true; invalidate(); }
  SetPreviewTarget(c: any) { this.previewTarget = c; invalidate(); }
  /** NCard.FlashRelicOnCard: an NRelicFlashVfx on the body at 2×, at Size × 0.5 (the centre). */
  FlashRelicOnCard(relic: any) {
    const v = N('Vfx.NRelicFlashVfx').Create(relic);
    if (!v) return;
    this.AddChild(v);
    v.Scale = v2(2, 2);
    v.Position = v2(0, 0);
  }
  rollingCost: string | null = null;
  private costTween: any;
  PlayRandomizeCostAnim() {
    this.costTween?.Kill();
    const t = this.costTween = tween();
    const offset = G.Rng.Chaotic.NextFloat$1(10);
    t.TweenMethod((value: number) => {
      this.rollingCost = Math.trunc(offset + value) % 8 > 3 ? '?' : String(Math.trunc(value) % 4);
      invalidate();
    }, 0, 50, G.Rng.Chaotic.NextFloat$2(.4, .6)).SetEase(1).SetTrans(1);
    t.TweenCallback(() => { this.rollingCost = null; invalidate(); });
  }
  AnimMultiCardPlay() {
    if (this.$freed) return $.Task.CompletedTask;
    const scale = this.Scale, y = this.Position.Y;
    this.PlayPileTween?.CustomStep?.(999);
    const t = this.PlayPileTween = tween().SetParallel();
    t.TweenProperty(this, 'modulate', TRANSPARENT(), .2);
    t.Chain().TweenInterval(G.SaveManager.Instance.PrefsSave.FastMode === G.FastModeType.Fast ? .1 : .2);
    t.TweenCallback(() => this.UpdateVisuals(G.PileType.Play, G.CardPreviewMode.Normal));
    t.Chain().TweenProperty(this, 'modulate', white(), .2).SetEase(1).SetTrans(7);
    t.TweenProperty(this, 'scale', scale, .25).From(v2(scale.X / 2, scale.Y / 2)).SetEase(1).SetTrans(7);
    t.TweenProperty(this, 'position:y', y, .25).From(y + 250).SetEase(1).SetTrans(10);
    return G.Cmd.CustomScaledWait(.4, .5, false, this.lifetime.Token);
  }
  /** NCard.AnimCardToPlayPile. */
  AnimCardToPlayPile() {
    const target = G.PileTypeExtensions.GetTargetPosition(G.PileType.Play, this);
    this.PlayPileTween?.CustomStep?.(999);
    this.PlayPileTween = tween().SetParallel(true);
    this.PlayPileTween.TweenProperty(this, 'position', target, 0.25).SetEase(1).SetTrans(7);
    this.PlayPileTween.TweenProperty(this, 'scale', v2(0.8, 0.8), 0.25).SetEase(1).SetTrans(7);
  }
}
NCard.Create = (card: any) => (card && !G.TestMode.IsOn ? new CardNodeView(card) : null);
