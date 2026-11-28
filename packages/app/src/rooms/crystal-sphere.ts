import { N, $, list, G } from '../game';
import { invalidate, ui, popOverlay, pushOverlay } from '../store';
import { play, safeGet, SceneSubscriptions } from '../bridge/support';
import { loc } from '../i18n';

const NMapScreen = N('Screens.Map.NMapScreen');

/**
 * NCrystalSphereScreen: the Crystal Sphere event's divination board. CrystalSphereMinigame holds the rules (fog cells,
 * hidden items, tools, divination count) and offers the rewards itself once the divinations run out. The view keeps
 * what the scene's nodes animate: the screen fade, NCrystalSphereMask's per-cell fog fades (the scry_reveal shader's
 * gridFadeParams / time), each NCrystalSphereCell's highlight, each NCrystalSphereItem's reveal and the dialogue line.
 */
const NCrystalSphereScreen = N('Events.Custom.CrystalSphere.NCrystalSphereScreen');
export class CrystalSphereView {
  kind = 'crystalsphere';
  UseSharedBackstop = false;
  busy = false;
  done = false;
  proceedOn = false;
  itemsShown = false;
  fx = { A: 0 };
  /** NCrystalSphereMask: (from alpha, to alpha, start time) per cell, and its clock. */
  fades = new Float32Array(121 * 3);
  time = 0;
  /** Cell highlight modulate (0.15 s) per cell, item reveal state per item. */
  cellA = new Map<any, { A: number; t: any }>();
  items = new Map<any, { Val: number; Scale: number }>();
  big = true;
  /** NCrystalSphereDialogue: the line, its x (random in 1100–1200) and a counter restarting the tween. */
  line = { text: '', x: 1291, gen: 0 };
  paint?: () => void;
  private subscriptions = new SceneSubscriptions();
  constructor(public game: any) {
    this.fades.set([1, 0, 0], 3 * 3); // NCrystalSphereMask._Ready
    for (const col of Array.from(game.cells as any[])) for (const cell of Array.from(col as any[])) {
      this.cellA.set(cell, { A: 0, t: null });
      this.subscriptions.on(cell, 'HighlightUpdated', () => this.highlight(cell));
      this.subscriptions.on(cell, 'FogUpdated', () => this.fog(cell));
    }
    for (const it of list(game.Items)) {
      this.items.set(it, { Val: 0, Scale: 1 });
      this.subscriptions.on(it, 'Revealed', () => this.revealed(it));
    }
    this.subscriptions.on(game, 'DivinationCountChanged', () => invalidate());
    this.subscriptions.on(game, 'Finished', () => this.finished());
    $.onFrame((dt: number) => { this.time += dt; this.paint?.(); return ui.overlays.includes(this); });
  }
  /** NCrystalSphereCell.OnEntityHighlightUpdated: white while highlighted and still hidden (0.15 s). */
  private highlight(cell: any) {
    const c = this.cellA.get(cell)!;
    c.t?.Kill();
    c.t = play(this, new $.WebTween());
    c.t.TweenProperty(c, 'a', cell.IsHighlighted && cell.IsHidden ? 1 : 0, 0.15);
    invalidate();
  }
  /** NCrystalSphereMask.UpdateMat. */
  private fog(cell: any) {
    const i = (cell.Y * 11 + cell.X) * 3, f = this.fades;
    const from = f[i + 2] === 0 ? 1 : f[i + 1];
    f.set([from, cell.IsHidden ? 1 : 0, this.time], i);
    invalidate();
  }
  /** NCrystalSphereItem.OnRevealed (the shine and the icon's bump) and NCrystalSphereScreen.OnItemRevealed (a line). */
  private revealed(it: any) {
    const r = this.items.get(it)!;
    const t = play(this, new $.WebTween());
    t.TweenInterval(0.25);
    t.Chain().TweenProperty(r, 'val', 1, 0.5).From(0);
    t.Parallel().TweenProperty(r, 'scale', 1.2, 0.15);
    t.Parallel().TweenProperty(r, 'scale', 1, 0.5).SetDelay(0.15);
    this.say(it.IsGood ? 'REVEAL_GOOD' : 'REVEAL_BAD', it.IsGood ? 5 : 3);
  }
  say(key: string, n: number) {
    const text = loc('events', `CRYSTAL_SPHERE.banter.${key}.${1 + Math.floor(Math.random() * n)}`);
    this.line = { text, x: 1100 + Math.random() * 100, gen: this.line.gen + 1 };
    invalidate();
  }
  /** SetBigDivination / SetSmallDivination. */
  tool(big: boolean) { this.big = big; this.game.SetTool(big ? G.CrystalSphereMinigame_CrystalSphereToolType.Big : G.CrystalSphereMinigame_CrystalSphereToolType.Small); invalidate(); }
  hover(cell: any) { if (cell) { if (!this.game.IsFinished) this.game.SetHoveredCell(cell); } else this.game.UnsetHoveredCell(); invalidate(); }
  /** OnCellClicked: only while divinations remain. */
  click(cell: any) {
    if (this.busy || this.game.DivinationCount <= 0 || !cell.IsHidden) return;
    this.busy = true; invalidate();
    Promise.resolve(G.TaskHelper.RunSafely(this.game.CellClicked(cell))).finally(() => { this.busy = false; invalidate(); });
  }
  /** OnMinigameFinished: the tools and texts go, the proceed button comes, and a closing line. */
  private finished() {
    this.done = true; this.proceedOn = true;
    this.say('END', 2);
    safeGet(() => NMapScreen.Instance.SetTravelEnabled(true), undefined);
  }
  proceed() { G.RunManager.Instance.Proceed(); }
  /** NOverlayStack.Remove (tools/e2e/coverage dismisses a finished board without leaving the room). */
  close() { if (this.done) popOverlay(this); }
  /** AfterOverlayOpened: fade in over 0.5 s, then the opening line and the items. */
  AfterOverlayOpened() {
    const t = play(this, new $.WebTween());
    t.TweenProperty(this.fx, 'a', 1, 0.5).From(0);
    t.Chain().TweenCallback(() => { this.say('START', 2); this.itemsShown = true; invalidate(); });
  }
  AfterOverlayShown() { if (this.game.IsFinished) this.proceedOn = true; invalidate(); }
  AfterOverlayHidden() { this.proceedOn = false; invalidate(); }
  AfterOverlayClosed() { this.subscriptions.clear(); safeGet(() => this.game.ForceMinigameEnd(), undefined); }
}
NCrystalSphereScreen.ShowScreen = (game: any) => {
  const v = new CrystalSphereView(game);
  pushOverlay(v);
  return v;
};
