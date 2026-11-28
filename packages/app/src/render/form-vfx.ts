import { Matrix, RenderTexture, Texture } from 'pixi.js';
import type { Spine } from '@esotericsoftware/spine-pixi-v8';
import { G, N, $ } from '../game';
import { SceneVfx } from './vfx-misc';
import { loadScene } from './scene';
import { activeStage, getApp } from './stage';
import { QuadBatch, loadShader } from './canvas';

type Form = 'Demon' | 'Echo' | 'Reaper' | 'Serpent' | 'Void';
const equipped = new WeakMap<object, FormView>();
const torso: Record<string, string> = { IRONCLAD: 'breathe', SILENT: 'body_3', REGENT: 'chest_particle_attach', NECROBINDER: 'body_upper2', DEFECT: 'torso_upper' };
const reaper: Record<string, string> = { IRONCLAD: 'bod_upper', SILENT: 'body_2', REGENT: 'body', NECROBINDER: 'body_lower', DEFECT: 'torso_upper' };

// The echo scene uses the live skeleton as the texture for its two outward-moving outlines.
async function echoLines(scene: SceneVfx, sp: Spine, strength: () => number) {
  const [app, shader] = await Promise.all([getApp(), loadShader('shaders/vfx/forms/echo/vfx_echo_form_echo_lines_shader.gdshader')]);
  if (!shader || sp.destroyed || scene.root.destroyed) return;
  const tex = RenderTexture.create({width: 512, height: 512});
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const ctx = cv.getContext('2d')!;
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 220);
  gradient.addColorStop(.5568, 'white'); gradient.addColorStop(1, 'black');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 256, 256);
  const mask = Texture.from(cv);
  const lines = new QuadBatch(2, shader, tex, {mask_texture: mask, scale_factor: 1.045, scale_center: [.75, .6], scale_alpha_smoothstep: [.5, 1]});
  scene.root.addChild(lines);
  lines.once('destroyed', () => { tex.destroy(true); mask.destroy(true); });
  let elapsed = 0;
  $.onFrame((dt: number) => {
    if (lines.destroyed || sp.destroyed) return false;
    app.renderer.render({container: sp, target: tex, clear: true, transform: new Matrix(.15, 0, 0, .15, 256, 512)});
    elapsed += dt;
    for (let i = 0; i < 2; i++) {
      const t = (elapsed / .65 + i / 2) % 1;
      const x = -256 - 35.75 * t * (.3 + .35 * t), y = -512 - 35.75 * t * (.45 - .15 * t);
      const alpha = Math.min(t * 4, (1 - t) / .75) * (.25 + strength() * .75);
      lines.quad(i, [x,y,x+512,y,x+512,y+512,x,y+512], 0,0,1,1,.546,.833,1,alpha);
    }
    lines.flush();
    return true;
  });
}

class FormView {
  $freed = false;
  private scene?: SceneVfx;
  private active: boolean;
  private ramp: number;
  private burst = false;
  constructor(private form: Form, private creature: any) {
    this.active = form === 'Void';
    this.ramp = this.active ? 1 : 0;
  }
  async show() {
    const stage = activeStage, kind = this.form.toLowerCase();
    const data = await loadScene('scenes/vfx/forms/' + kind + '/vfx_' + kind + '_form_idle_vfx.tscn');
    if (!data || this.$freed || !stage || stage !== activeStage) { this.QueueFree(); return; }
    const v = this.scene = new SceneVfx(data);
    const ex = data.exports!;
    const char = this.creature.Player?.Character.Id.Entry;
    const bone = this.form === 'Void' ? 'head' : this.form === 'Reaper' ? reaper[char] :
      this.form === 'Serpent' && char === 'DEFECT' ? 'torso_twist' : torso[char];
    this.SetActive(this.active);
    if (this.burst) this.OnEffectTriggered();
    let copied = false;
    $.onFrame((dt: number) => {
      if (this.$freed) return false;
      if (activeStage !== stage || !N('Rooms.NCombatRoom').Instance?.GetCreatureNode(this.creature)) { this.QueueFree(); return false; }
      const a = stage.actors.get(this.creature);
      if (!a || a.root.destroyed) return true;
      if (!v.root.parent) a.root.addChildAt(v.root, 0);
      const cv = stage.view.GetCreatureNode(this.creature);
      v.root.scale.x = cv.formFacing * cv.bodyFlip;
      const sp = a.spine, b = sp && bone && sp.skeleton.findBone(bone);
      if (sp && b && ex._boneFollower) {
        v.node(ex._boneFollower).position.copyFrom(v.root.toLocal({x:b.worldX, y:b.worldY}, sp));
      }
      this.ramp = Math.max(0, Math.min(1, this.ramp + (this.active ? dt : -dt) * (this.form === 'Void' ? 2 : 1)));
      const t = this.ramp * this.ramp * (3 - 2 * this.ramp);
      if (ex._snakesContainer) v.node(ex._snakesContainer).alpha = .251 + .518 * t;
      if (ex._glow) v.node(ex._glow).alpha = .5 + .5 * t;
      for (const path of ex._swords ?? []) v.node(path).scale.set(.7 + .3 * t);
      if (sp && this.form === 'Echo' && !copied) { copied = true; void echoLines(v, sp, () => this.ramp); }
      return true;
    });
  }
  OnEffectTriggered() {
    this.burst = true;
    if (this.form === 'Serpent') this.ramp = 1;
    if (!this.scene) return;
    this.burst = false;
    const group = this.scene.s.exports?._effectTriggeredParticles;
    for (const [p, e] of this.scene.ps) if (group && p.startsWith(group + '/')) e.restart();
  }
  SetActive(on: boolean) {
    this.active = on;
    if (!this.scene) return;
    const ex = this.scene.s.exports!;
    for (const [p, e] of this.scene.ps) if (p === ex._speckParticles || p.startsWith(ex._powerActiveParticles + '/')) e.emitting = on;
  }
  QueueFree() { this.$freed = true; this.scene?.destroy(); }
}

for (const form of ['Demon', 'Echo', 'Reaper', 'Serpent', 'Void'] as const) {
  N('Vfx.Forms.N' + form + 'FormVfx').Create = (creature: any) => {
    if (G.TestMode.IsOn || !N('Rooms.NCombatRoom').Instance?.GetCreatureNode(creature)) return null;
    equipped.get(creature)?.QueueFree();
    const v = new FormView(form, creature);
    equipped.set(creature, v);
    void v.show();
    return v;
  };
}
