import { Skin, type Spine } from '@esotericsoftware/spine-pixi-v8';
import { ColorMatrixFilter } from 'pixi.js';
import { useEffect } from 'preact/hooks';
import { $, N } from '../game';
import { playLoop, stopLoop } from '../audio';
import { popOverlay, pushOverlay } from '../store';
import { globalVfxRoot } from '../render/cardfx';
import { loadScene } from '../render/scene';
import { SceneVfx } from '../render/vfx-misc';

const power = 'VfxPosition/PowerParticles', finale = 'VfxPosition/FinaleParticles';
const pip = 'VfxPosition/ByrdpipContainer', adult = 'VfxPosition/ByrdineContainer';
const sounds = ['event:/sfx/byrdpip/byrdlett_evolution', 'event:/music/byrdlett_evolution_music'];

// NByrdEvolutionVfx alternates the two skeletons, shortening each cycle, then plays be_born.
export class ByrdEvolution {
  private animation?: SceneVfx;
  private born?: Spine;
  private glow?: ColorMatrixFilter;
  private finished = new $.TaskCompletionSource();
  private skipped = false;
  private closed = false;
  private age = 0;
  private hidden = false;
  constructor(private baby: any, private evolved: any) {}
  async PlayAnimation() {
    const scene = await loadScene('scenes/vfx/byrd_evolution_vfx.tscn');
    const layer = globalVfxRoot();
    if (this.closed) return;
    if (!scene || !layer) { popOverlay(this); return; }
    const v = this.animation = new SceneVfx(scene, { [power]: { emitting: false, speed: 3 }, [finale]: { emitting: false } }, {}, (path, sp) => {
      const isBaby = path.startsWith(pip);
      const skin = new Skin('evolution');
      const character = this.baby.Owner.Character.Id.Entry.toLowerCase();
      const eye = sp.skeleton.data.findSkin('eye/' + (character === 'necrobinder' ? 'necro' : character)) ?? sp.skeleton.data.findSkin('eye/ironclad');
      const hair = sp.skeleton.data.findSkin(isBaby ? this.baby.Skin : this.evolved.Hair);
      if (hair) skin.addSkin(hair);
      if (!isBaby && eye) skin.addSkin(eye);
      sp.skeleton.setSkin(skin);
      sp.skeleton.setSlotsToSetupPose();
      if (!isBaby) this.born = sp;
      sp.state.setAnimation(0, !isBaby && this.inFinale ? 'be_born' : 'stand_still', isBaby || !this.inFinale);
    });
    layer.addChild(v.root);
    const baby = v.node(pip), grown = v.node(adult);
    const white = this.glow = new ColorMatrixFilter();
    white.brightness(10, false);
    baby.filters = grown.filters = [white];
    grown.scale.set(0);
    baby.y = 800;
    for (const s of sounds) playLoop(s, false);
    let phase = 0, elapsed = 0, reps = 10, duration = .5, speed = 3;
    const accelerate = () => {
      if (duration * .85 >= .05) duration *= .85;
      const emitter = v.p(power);
      if (emitter) emitter.speed = speed *= 1.11;
    };
    $.onFrame((dt: number) => {
      if (this.closed) return false;
      this.age += dt;
      v.root.visible = !this.hidden;
      v.root.alpha = this.skipped ? 1 : Math.min(1, this.age / .5);
      if (this.inFinale) {
        if (this.age >= 3) popOverlay(this);
        return !this.closed;
      }
      if (this.skipped) { this.startFinale(); return true; }
      if (this.age < 1.5) {
        baby.y = 800 * Math.pow(1 - Math.min(1, Math.max(0, (this.age - .75) / .5)), 2);
        return true;
      }
      if (!phase) { phase = 1; accelerate(); }
      elapsed += dt;
      if (phase === 3) {
        if (elapsed >= duration) this.startFinale();
        return true;
      }
      const t = elapsed / duration;
      const out = phase === 1 ? baby : grown, into = phase === 1 ? grown : baby;
      out.scale.set(1 - Math.min(1, t) ** 2);
      const last = phase === 1 && reps === 0;
      into.scale.set(last ? Math.max(0, Math.min(1, (t - 1) / .6)) : 1 - Math.max(0, Math.min(1, 2 - t)) ** 2);
      if (t >= (last ? 1.6 : 2)) {
        elapsed = 0;
        accelerate();
        if (phase === 1) {
          if (reps === 10) v.restart([power]);
          if (reps === 0) v.emit([power], false);
          phase = reps-- > 0 ? 2 : 3;
        } else phase = 1;
      }
      return true;
    });
    return this.finished.Task;
  }
  private inFinale = false;
  private startFinale() {
    const v = this.animation!;
    this.inFinale = true;
    this.age = 0;
    v.node(pip).visible = false;
    v.node(adult).scale.set(1);
    v.node(adult).filters = [];
    v.restart([finale, power]);
    v.emit([power], false);
    this.born?.state.setAnimation(0, 'be_born', false);
    if (this.skipped) for (const s of sounds) stopLoop(s);
  }
  skip() { if (!this.hidden) this.skipped = true; }
  AfterOverlayShown() { this.hidden = false; }
  AfterOverlayHidden() { this.hidden = true; }
  AfterOverlayClosed() {
    this.closed = true;
    this.animation?.destroy();
    this.glow?.destroy();
    for (const s of sounds) stopLoop(s);
    this.finished.TrySetResult();
  }
}

N('Vfx.NByrdEvolutionVfx').ShowScreen = (baby: any, adult: any) => {
  const screen = new ByrdEvolution(baby, adult);
  pushOverlay(screen);
  return screen;
};
export function EvolutionInput({ screen }: { screen: ByrdEvolution }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (['Enter', 'Escape', ' '].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); screen.skip(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [screen]);
  return <div class="byrd-evolution" style={{ position: 'absolute', inset: 0 }} onPointerDown={e => { if (e.button === 0) screen.skip(); }} />;
}
