import type { Spine } from '@esotericsoftware/spine-pixi-v8';
import { $, G, N } from '../game';

/** Controller for the single %KaiserCrab/Visuals skeleton shared by Crusher and Rocket. */
export class KaiserCrabView extends N('Vfx.Backgrounds.NKaiserCrabBossBackground') {
  private spine: Spine | null = null;
  private pending: ((sp: Spine) => void)[] = [];
  private visible = false;
  private right: 'default' | 'charging' | 'resting' = 'default';
  private readonly lifetime = new $.CancellationTokenSource();
  bind(sp: Spine) {
    if (this.lifetime.IsCancellationRequested) return;
    this.spine = sp;
    sp.visible = this.visible;
    ['body/idle_loop', 'left/idle_loop', 'right/idle_loop'].forEach((name, i) => sp.state.setAnimation(i, name, true));
    for (const f of this.pending.splice(0)) f(sp);
  }
  SetVisible(visible: boolean) { this.visible = visible; if (this.spine) this.spine.visible = visible; }
  dispose() { this.lifetime.Cancel(); this.pending = []; this.spine = null; }
  private play(track: number, name: string, next?: string, reaction?: string) {
    const apply = (sp: Spine) => {
      sp.state.setAnimation(track, name, false);
      if (next) sp.state.addAnimation(track, next, true, 0);
      if (reaction) {
        sp.state.setAnimation(3, 'reactions/' + reaction, false);
        sp.state.addEmptyAnimation(3, 0, 0);
      }
    };
    if (this.spine) apply(this.spine); else if (!this.lifetime.IsCancellationRequested) this.pending.push(apply);
  }
  PlayAttackAnim(side: number, animation: string, duration: number) {
    const arm = side === 0 ? 'left' : 'right';
    this.play(side + 1, arm + '/' + animation, arm + '/idle_loop', 'attack_' + arm);
    return G.Cmd.Wait$3(duration, this.lifetime.Token);
  }
  PlayHurtAnim(side: number) {
    if (side === 0) this.play(1, 'left/hurt', 'left/idle_loop', 'hurt_left');
    else {
      const suffix = this.right === 'resting' ? '_resting' : this.right === 'charging' ? '_charged' : '';
      const idle = this.right === 'resting' ? 'rest_loop' : this.right === 'charging' ? 'charged_loop' : 'idle_loop';
      this.play(2, 'right/hurt' + suffix, 'right/' + idle, 'hurt_right');
    }
  }
  PlayArmDeathAnim(side: number) {
    if (side === 0) this.play(1, 'left/die', undefined, 'hurt_left');
    else this.play(2, this.right === 'resting' ? 'right/die_resting' : 'right/die', undefined, 'hurt_right');
  }
  PlayBodyDeathAnim() { this.play(0, 'body/die'); }
  PlayRightSideChargeUpAnim(duration: number) {
    this.right = 'charging';
    this.play(2, 'right/charge_up', 'right/charged_loop', 'attack_right');
    return G.Cmd.Wait$3(duration, this.lifetime.Token);
  }
  PlayRightSideHeavy(duration: number) {
    this.right = 'resting';
    this.play(2, 'right/attack_heavy', 'right/rest_loop', 'attack_right');
    return G.Cmd.Wait$3(duration, this.lifetime.Token);
  }
  PlayRightRecharge(duration: number) {
    this.right = 'default';
    this.play(2, 'right/wake_up', 'right/idle_loop');
    return G.Cmd.Wait$3(duration, this.lifetime.Token);
  }
}
