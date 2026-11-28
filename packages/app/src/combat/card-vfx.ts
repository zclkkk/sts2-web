import { N, $, G } from '../game';
import { tween, Web, v2, bezier, k, lerp, safe, frame } from './nodes';
import { CardNodeView, NCard } from './card';

const NCardFlyVfx = N('Vfx.NCardFlyVfx');
const NCardFlyShuffleVfx = N('Vfx.NCardFlyShuffleVfx');
const NCardFlyPowerVfx = N('Vfx.NCardFlyPowerVfx');

/** NCardTrailVfx: Line2D trails, sparks and silhouettes following a node (drawn by render/cardfx.ts). */
export class TrailVfx {
  static all = new Set<TrailVfx>();
  alpha = 1;
  spritesAlpha = 0;
  spritesScale = 1;
  following = true;
  x = 0; y = 0; rot = 0;
  constructor(public follow: any, public character: string) {
    const tw = tween().SetParallel(true);
    tw.TweenProperty(this, 'sprites_scale', 0.5, 0.5).SetEase(0).SetTrans(7).SetDelay(0.25);
    tw.TweenProperty(follow, 'modulate:a', 0.75, 0.5).SetEase(1).SetTrans(7);
    tw.TweenProperty(this, 'sprites_alpha', 1, 1).SetEase(1).SetTrans(7);
    this.track();
    TrailVfx.all.add(this);
  }
  get SpritesScale() { return this.spritesScale; }
  set SpritesScale(v: number) { this.spritesScale = v; }
  get SpritesAlpha() { return this.spritesAlpha; }
  set SpritesAlpha(v: number) { this.spritesAlpha = v; }
  track() {
    if (!this.following) return;
    const t = this.follow?.xf?.() ?? { x: this.follow?.X ?? 0, y: this.follow?.Y ?? 0, rot: 0 };
    this.x = t.x; this.y = t.y; this.rot = this.follow?.Rotation ?? t.rot;
  }
  /** NCardTrailVfx.FadeOut: stops following, fades over 0.5 s. */
  FadeOut(): Promise<void> {
    this.following = false;
    return new Promise((r) => {
      const tw = tween();
      tw.TweenProperty(this, 'alpha', 0, 0.5);
      tw.whenFinished(() => { this.free(); r(); });
    });
  }
  get Alpha() { return this.alpha; }
  set Alpha(v: number) { this.alpha = v; }
  free() { TrailVfx.all.delete(this); }
}
const trailOf = (path: string) => (/card_trail_(\w+)/.exec(String(path ?? ''))?.[1] ?? 'ironclad');
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** NCardFlyVfx: the card arcs to its pile, darkening and shrinking to a trail, then swooshes away. */
export class CardFlyVfx extends Web(NCardFlyVfx) {
  SwooshAwayCompletion = new $.TaskCompletionSource();
  private trail: TrailVfx | null = null;
  constructor(private card: CardNodeView, private end: any, private adding: boolean, private trailPath: string) { super(); }
  $entered() {
    if (this.trail) return;
    const card = this.card, start = card.GlobalPosition;
    this.trail = new TrailVfx(card, trailOf(this.trailPath));
    const arc = this.end.Y < 540 ? -500 : 500 + rand(100, 400);
    let speed = rand(1.1, 1.25);
    const accel = rand(2, 2.5), dur = rand(1, 1.75);
    card.$onExit.push(() => { this.trail?.free(); this.SwooshAwayCompletion.TrySetResult(); this.QueueFree(); });
    const c = v2(start.X + (this.end.X - start.X) * 0.5, start.Y + (this.end.Y - start.Y) * 0.5 - arc);
    let time = 0, phase = 0, fading = false;
    $.onFrame((dt: number) => {
      if (this.$freed || card.$freed) return false;
      time += speed * dt;
      if (phase === 0) {
        speed += accel * dt;
        if (time / dur <= 1) {
          const ahead = bezier(start, this.end, c, (time + 0.05) / dur);
          card.GlobalPosition = bezier(start, this.end, c, time / dur);
          const p = card.GlobalPosition, want = Math.atan2(ahead.Y - p.Y, ahead.X - p.X) + Math.PI / 2 - (card.$parent?.Rotation ?? 0);
          card.Rotation = lerpAngle(card.Rotation, want, k(dt, 12));
          const f = Math.min(Math.max((time * 3) / dur, 0), 1);
          card.Body.Modulate = new $.Color(1 - f, 1 - f, 1 - f, 1);
          card.Body.Scale = v2(lerp(1, 0.1, f), lerp(1, 0.1, f));
          this.trail?.track();
          return;
        }
        card.GlobalPosition = this.end;
        this.trail?.track();
        if (this.adding) safe(() => card.Model.Pile?.InvokeCardAddFinished(), null);
        phase = 1;
        time = 0;
        return;
      }
      if (time / dur <= 1) {
        if (time / dur > 0.25 && !fading) { fading = true; void this.trail?.FadeOut(); }
        const s = Math.max(lerp(0.1, -0.15, time / dur), 0);
        card.Body.Scale = v2(s, s);
        return;
      }
      this.SwooshAwayCompletion.TrySetResult();
      card.QueueFree();
      return false;
    });
  }
}
const lerpAngle = (a: number, b: number, t: number) => { const d = ((((b - a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; return a + d * t; };
NCardFlyVfx.Create = (card: any, destination: any, adding: boolean | string, trailPath?: string) => {
  if (G.TestMode.IsOn || !(card instanceof CardNodeView)) return null;
  const end = typeof destination === 'number' ? G.PileTypeExtensions.GetTargetPosition(destination, card)
    : destination instanceof G.Creature ? N('Rooms.NCombatRoom').Instance?.GetCreatureNode(destination)?.VfxSpawnPosition
    : destination.GlobalPosition ?? destination;
  if (!end) return null;
  return new CardFlyVfx(card, end, adding === true, trailPath ?? String(adding));
};

/** NCardFlyShuffleVfx: a card silhouette arcs from pile to pile (cards moving without a node, e.g. the shuffle). */
export class ShuffleFlyVfx extends Web(NCardFlyShuffleVfx) {
  static all = new Set<ShuffleFlyVfx>();
  alpha = 1;
  trail: TrailVfx | null = null;
  constructor(private start: any, private end: any, private trailPath: string, private target: any) { super(); }
  get Alpha() { return this.alpha; }
  set Alpha(v: number) { this.alpha = v; }
  $entered() {
    if (this.trail) return;
    const cpo = rand(-300, 400);
    let speed = rand(1.1, 1.25);
    const accel = rand(2, 2.5), arc = this.end.Y < 540 ? -500 : 500 + cpo, dur = rand(1, 1.75);
    this.trail = new TrailVfx(this, trailOf(this.trailPath));
    ShuffleFlyVfx.all.add(this);
    const c = v2(this.start.X + (this.end.X - this.start.X) * 0.5, this.start.Y + (this.end.Y - this.start.Y) * 0.5 - arc);
    let time = 0, phase = 0, fading = false;
    this.Scale = v2(1, 1);
    $.onFrame((dt: number) => {
      if (this.$freed) return false;
      time += speed * dt;
      if (phase === 0) {
        speed += accel * dt;
        if (time / dur <= 1) {
          const p = bezier(this.start, this.end, c, time / dur), q = bezier(this.start, this.end, c, (time + 0.05) / dur);
          this.Position = p;
          this.Rotation = Math.atan2(q.Y - p.Y, q.X - p.X) + Math.PI / 2;
          this.trail?.track();
          return;
        }
        this.Position = this.end;
        this.trail?.track();
        safe(() => this.target.InvokeCardAddFinished(), null);
        phase = 1; time = 0;
        return;
      }
      if (time / dur <= 1) {
        if (time / dur > 0.25 && !fading) { fading = true; void this.trail?.FadeOut(); }
        const s = Math.max(lerp(0.1, -0.1, time / dur), 0);
        this.Scale = v2(s, s);
        return;
      }
      const tw = tween();
      tw.TweenProperty(this, 'alpha', 0, 0.8);
      tw.TweenCallback(() => { ShuffleFlyVfx.all.delete(this); this.QueueFree(); });
      return false;
    });
  }
}
NCardFlyShuffleVfx.Create = (startPile: any, targetPile: any, trailPath: string) => {
  if (G.TestMode.IsOn) return null;
  const at = (t: number) => G.PileTypeExtensions.GetTargetPosition(t, null);
  return new ShuffleFlyVfx(at(startPile.Type), at(targetPile.Type), trailPath, targetPile);
};

/**
 * NCardSmithVfx (vfx_card_smith.tscn): with cards, each (a new NCard in an HBox, 345 px apart) scales 0 → 1 over
 * 0.25 s (Cubic Out); then three hammer hits 0.25 s apart — card_smith.mp3 on the first, Spark1..3 (hammer mark, impact
 * circle, sparks; render/cardfx.ts), a weak vertical punch (180 ± 10°) and the card snapping to 20° / −10° / 5°
 * (0.05 s Elastic Out); 0.4 s later the cards fly to their pile (or shrink away if they have none). On a hand card
 * (Create(NCard)) only the three sparks play, where the card is.
 */
export class CardSmithVfx extends Web(N('Vfx.NCardSmithVfx')) {
  static pending: { node: any; spark: number }[] = [];
  constructor(private cards: any[], private cardNode: CardNodeView | null, private sfx: boolean) { super(); }
  private spark(n: number) { CardSmithVfx.pending.push({ node: this, spark: n }); }
  private shake() { safe(() => N('NGame').Instance?.ScreenShake?.(G.ShakeStrength.Weak, G.ShakeDuration.Short, 180 + rand(-10, 10)), null); }
  $entered() {
    const audio = () => { if (this.sfx) safe(() => $.ext('MegaCrit.Sts2.Core.Audio.Debug.NDebugAudioManager').Instance?.Play('card_smith.mp3', 1, 1), null); };
    if (this.cardNode || !this.cards.length) {
      if (this.cardNode) { this.GlobalPosition = this.cardNode.GlobalPosition; this.Scale = v2(this.cardNode.Scale.X, this.cardNode.Scale.Y); }
      audio();
      const t = tween();
      t.Parallel().TweenCallback(() => this.spark(1));
      t.TweenInterval(0.25);
      t.Chain().TweenCallback(() => this.spark(2));
      t.TweenInterval(0.25);
      t.Chain().TweenCallback(() => this.spark(3));
      t.TweenInterval(0.4);
      t.whenFinished(() => this.QueueFree());
      return;
    }
    const nodes = this.cards.map((c: any, i: number) => {
      const n = NCard.Create(c) as CardNodeView;
      this.AddChild(n);
      n.Position = v2((i - (this.cards.length - 1) / 2) * 345, 0);
      n.Scale = v2(0, 0);
      return n;
    });
    const t = tween();
    for (const n of nodes) t.Parallel().TweenProperty(n, 'scale', v2(1, 1), 0.25).SetEase(1).SetTrans(7);
    if (this.sfx) t.Chain().TweenCallback(audio);
    t.Parallel().TweenCallback(() => this.spark(1));
    t.Parallel().TweenCallback(() => this.shake());
    for (const n of nodes) t.Parallel().TweenProperty(n, 'rotation_degrees', 20, 0.05).SetTrans(6).SetEase(1);
    t.TweenInterval(0.25);
    t.Chain().TweenCallback(() => this.spark(2));
    for (const n of nodes) t.Parallel().TweenProperty(n, 'rotation_degrees', -10, 0.05).SetTrans(6).SetEase(1);
    t.Parallel().TweenCallback(() => this.shake());
    t.TweenInterval(0.25);
    t.Chain().TweenCallback(() => this.spark(3));
    for (const n of nodes) t.Parallel().TweenProperty(n, 'rotation_degrees', 5, 0.05).SetTrans(6).SetEase(1);
    t.Parallel().TweenCallback(() => this.shake());
    t.TweenInterval(0.4);
    t.whenFinished(() => {
      if (this.$freed || !nodes[0].IsInsideTree()) return;
      if (safe(() => this.cards[0].Pile, null) == null) {
        const out = tween();
        for (const n of nodes) out.SetParallel().TweenProperty(n, 'scale', v2(0, 0), 0.15);
        out.whenFinished(() => this.QueueFree());
        return;
      }
      let last: any = null;
      nodes.forEach((n) => {
        const target = G.PileTypeExtensions.GetTargetPosition(n.Model.Pile.Type, n);
        const g = n.GlobalPosition;
        n.Reparent(this);
        n.GlobalPosition = g;
        last = NCardFlyVfx.Create(n, target, false, n.Model.Owner.Character.TrailPath);
        G.GodotTreeExtensions.AddChildSafely(N('NRun').Instance.GlobalUi.TopBar.TrailContainer, last);
      });
      if (last) void last.SwooshAwayCompletion.Task.then(() => this.QueueFree());
      else this.QueueFree();
    });
  }
}
N('Vfx.NCardSmithVfx').Create = (a?: any, playSfx = true) => {
  if (G.TestMode.IsOn) return null;
  if (a instanceof CardNodeView) return new CardSmithVfx([], a, playSfx);
  return new CardSmithVfx(a ? [...$.iter(a)] : [], null, playSfx);
};



/** Curve2D of vfx_card_power_fly.tscn (in, out, position per point), baked for length sampling. */
const SWOOSH = [0, 0, 0, 0, 0, 0, 50.0031, 14.2866, -50.0031, -14.2866, -85, -37, 1.86905, 73.8276, -1.86905, -73.8276, -182, -149,
  -115.699, -12.5866, 115.699, 12.5866, 67, -228, 40.9602, -107.087, -40.9602, 107.087, 209, 41, 162.128, 8.78094, -162.128, -8.78094, -167, 160, 0, 0, 0, 0, -427, 27];
function bakeSwoosh(endX: number, endY: number) {
  const pts: { p: number[]; i: number[]; o: number[] }[] = [];
  for (let j = 0; j < SWOOSH.length; j += 6) pts.push({ i: [SWOOSH[j], SWOOSH[j + 1]], o: [SWOOSH[j + 2], SWOOSH[j + 3]], p: [SWOOSH[j + 4], SWOOSH[j + 5]] });
  pts[pts.length - 1].p = [endX, endY];
  const out: number[][] = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s].p, b = pts[s + 1].p, c1 = [a[0] + pts[s].o[0], a[1] + pts[s].o[1]], c2 = [b[0] + pts[s + 1].i[0], b[1] + pts[s + 1].i[1]];
    for (let q = s ? 1 : 0; q <= 32; q++) {
      const t = q / 32, u = 1 - t;
      out.push([u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0], u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1]]);
    }
  }
  const len = [0];
  for (let q = 1; q < out.length; q++) len.push(len[q - 1] + Math.hypot(out[q][0] - out[q - 1][0], out[q][1] - out[q - 1][1]));
  const total = len[len.length - 1];
  const sample = (d: number) => {
    let q = 1;
    while (q < len.length - 1 && len[q] < d) q++;
    const f = (d - len[q - 1]) / (len[q] - len[q - 1] || 1), a = out[q - 1], b = out[q];
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, rot: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  };
  return { total, sample };
}
/** NCardFlyPowerVfx: a played power swooshes along a curve into its owner, spinning faster as it goes. */
export class CardFlyPowerVfx extends Web(NCardFlyPowerVfx) {
  private trail: TrailVfx | null = null;
  private curve: ReturnType<typeof bakeSwoosh>;
  constructor(public CardNode: CardNodeView) {
    super();
    const g = CardNode.GlobalPosition;
    this.Position = g;
    const owner = CardNode.Model.Owner;
    const node = N('Rooms.NCombatRoom').Instance?.GetCreatureNode(owner.Creature);
    const spawn = node?.VfxSpawnPosition ?? v2(g.X, g.Y);
    this.curve = bakeSwoosh(spawn.X - g.X, spawn.Y - g.Y);
    this.trailPath = owner.Character.TrailPath;
  }
  private trailPath: string;
  $entered() { if (!this.trail) this.trail = new TrailVfx(this.CardNode, trailOf(this.trailPath)); }
  GetDuration() { return this.curve.total / 3000 + 0.05; }
  async PlayAnim() {
    const card = this.CardNode, dur = this.curve.total / 3000;
    tween().TweenProperty(card, 'scale', v2(0.1, 0.1), 0.3);
    let acc = 0, shrinking = false;
    while (acc < dur) {
      const dt = await frame();
      if (this.$freed) break;
      acc += dt;
      const n = acc / dur, s = this.curve.sample(n * n * this.curve.total);
      card.GlobalPosition = v2(this.Position.X + s.x, this.Position.Y + s.y);
      const d = s.rot - card.Rotation, max = lerp(Math.PI, Math.PI * 50, n) * dt;
      card.Rotation += Math.sign(d) * Math.min(Math.abs(d), max);
      this.trail?.track();
      if (n >= 0.9 && !shrinking) { shrinking = true; tween().TweenProperty(card, 'scale', v2(0, 0), Math.max(0.01, dur - acc)); }
    }
    safe(() => N('NGame').Instance?.ScreenShake?.(G.ShakeStrength.Medium, G.ShakeDuration.Short), null);
    if (this.trail) await this.trail.FadeOut();
    card.QueueFree();
    this.QueueFree();
  }
}
NCardFlyPowerVfx.Create = (card: any) => (G.TestMode.IsOn || !(card instanceof CardNodeView) ? null : new CardFlyPowerVfx(card));
