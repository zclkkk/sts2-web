import { $, G, N } from '../game';
import { CardNodeView } from '../combat/card';
import { frame, v2, Web } from '../combat/nodes';
import { invalidate } from '../store';
import { curveAt, pendingFx } from './cardfx';
import { buildScene, followParticles, loadScene } from './scene';

const slow = N('Vfx.Cards.NCardExhaustVfx'), quick = N('Vfx.Cards.NCardExhaustQuickVfx');
const scene = 'scenes/vfx/ui/card/vfx_card_exhaust';
const curve = [[0, 0, 0, 1.2174433], [.25, .14571428, 0, 0], [.5959822, .50122446, 3.0563264, 3.0563264], [1, 1, 0, 0]];

class CardExhaust extends Web(slow) {
  private height = -211;
  private burning = true;
  constructor(private card: CardNodeView) {
    super();
    this.Position = card.GlobalPosition;
    this.AddChild(card);
    card.Position = v2(0, 0);
    card.exhaust = { offset: Math.random(), threshold: -.2 };
  }
  async PlayAnimation() {
    const card = this.card;
    pendingFx.push({
      node: this, draw: async root => {
        const data = await loadScene(scene + '.tscn');
        if (!data || this.$freed || root.destroyed || !this.burning) return;
        for (const it of data.items.filter(i => i.k === 'particles')) {
          const fx = followParticles(it, () => {
            const p = this.GlobalPosition;
            return [p.X + it.m[4], p.Y + this.height + it.m[5] + 211, 0, 1];
          });
          root.addChild(fx.view);
          this.stops.push(fx.stop);
          this.$onExit.push(() => { if (!fx.view.destroyed) fx.view.destroy({ children: true }); });
        }
      }
    });
    for (let elapsed = 0; elapsed < .4; elapsed += await frame()) {
      if (this.$freed) return;
      const t = curveAt(curve, elapsed / .4);
      card.exhaust!.threshold = t - .2;
      this.height = -211 + 422 * t;
    }
    if (this.$freed) return;
    this.burning = false;
    this.stops.forEach(stop => stop());
    card.Visible = false;
    invalidate();
    void G.Cmd.Wait$2(2).then(() => this.QueueFree());
  }
  private stops: (() => void)[] = [];
}
slow.Create = (card: any) => !G.TestMode.IsOn && card instanceof CardNodeView ? new CardExhaust(card) : null;

// From hand (including Ethereal): anticipation follows the card. On release
// the burst stays in the room while its former card leaves the tree.
class QuickExhaust extends Web(quick) {
  constructor(private card: CardNodeView) {
    super();
    card.AddChild(this);
    this.$onExit.push(() => { if (!this.burst) card.QueueFree(); });
  }
  private burst = false;
  private hideAnticipation: (() => void) | null = null;
  private particles(group: string) {
    pendingFx.push({
      node: this, draw: async root => {
        const sc = await loadScene(scene + '_quick.tscn');
        const anticipation = group === 'card_mask/';
        if (!sc || this.$freed || root.destroyed || (anticipation && this.burst)) return;
        // Reuse the scene's alpha mask and original particle transforms inside the group.
        const items = sc.items.map(it => it.k === 'particles' ? { ...it, emitting: true } : it);
        const effect = buildScene({ ...sc, items }, path => path.startsWith(group));
        root.addChild(effect);
        const position = () => {
          const g = this.xf();
          effect.position.set(g.x, g.y);
          effect.scale.set(g.sx, g.sy);
          effect.rotation = g.rot;
        };
        position();
        const stop = anticipation ? $.onFrame(position) : null;
        const destroy = () => {
          stop?.();
          if (!effect.destroyed) effect.destroy({ children: true });
        };
        if (anticipation) this.hideAnticipation = destroy;
        this.$onExit.push(destroy);
      }
    });
  }
  async PlayAnimation() {
    this.particles('card_mask/');
    await G.Cmd.Wait$2(.2);
    if (this.$freed) return;
    this.burst = true;
    this.hideAnticipation?.();
    const room = N('Rooms.NCombatRoom').Instance;
    if (room) this.Reparent(room.Ui);
    this.card.QueueFree();
    if (this.$freed) return;
    this.particles('vfx_particles/');
    void G.Cmd.Wait$2(2).then(() => this.QueueFree());
  }
}
quick.Create = (card: any) => !G.TestMode.IsOn && card instanceof CardNodeView ? new QuickExhaust(card) : null;
