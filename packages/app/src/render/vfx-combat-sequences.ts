// Godot scene sequences entered from card, creature and relic commands.
import { Skin } from '@esotericsoftware/spine-pixi-v8';
import type { Container } from 'pixi.js';
import { G, $, N } from '../game';
import { edge, view } from '../view';
import { ui } from '../store';
import { SceneVfx, VfxNode } from './vfx-misc';
import { activeStage } from './stage';
import { loadScene } from './scene';
import { playCombatVfx } from './cardfx';

const room = () => N('Rooms.NCombatRoom').Instance;
const actor = (c: any) => room()?.GetCreatureNode(c);
const wait = (seconds: number) => G.Cmd.Wait$2(seconds, false);
const attach = (parent: any, child: any) => G.GodotTreeExtensions.AddChildSafely(parent, child);

// The rule subscribes before deferring AddChild. Finished releases its await only after the last hit.
N('Vfx.NRollingBoulderVfx').Create = (creatures: any, damage: number) => {
  if (G.TestMode.IsOn) return null;
  const targets = new Set<any>(creatures);
  const finished = new $.TaskCompletionSource();
  let onHit: any;
  const n = new VfxNode(async node => {
    const combat = room();
    const positions = [...targets].map(c => combat?.GetCreatureNode(c)?.slot).filter(Boolean);
    if (!positions.length) { node.QueueFree(); return; }
    const v = await node.scene('scenes/vfx/vfx_rolling_boulder.tscn');
    if (!v || !activeStage || combat !== room()) { node.QueueFree(); return; }
    const ratio = damage / (damage + 40), scale = ratio * 1.5;
    const ground = positions.reduce((sum, slot) => sum + slot.y, 0) / positions.length;
    const flight = .5 - .25 * ratio, offset = 600 + 400 * ratio;
    const speed = offset / flight, spin = (600 + 400 * ratio) * Math.PI / 180;
    let gravity = 2 * (ground + 150) / (flight * flight);
    let x = 960 - offset, y = -150, vy = 0, elapsed = 0, landed = false;
    const shadow = v.node('Shadow'), rock = v.node('Boulder');
    const shadowY = shadow.y, shadowScale = shadow.scale.clone();
    activeStage.backVfx.addChild(shadow);
    node.$onExit.push(() => shadow.destroy({ children: true }));
    v.root.scale.set(scale);
    v.root.position.set(x,y);
    const slams = ['SlamBehind','SlamFront'];
    $.onFrame((dt: number) => {
      if (node.$freed) return false;
      if (combat !== room()) { node.QueueFree(); return false; }
      vy += gravity * dt; x += speed * dt; y += vy * dt;
      rock.rotation += spin * dt;
      shadow.position.set(x, ground + shadowY * scale);
      shadow.scale.set(shadowScale.x * scale * y/ground, shadowScale.y * scale * y/ground);
      for (const c of targets) {
        const cv = combat.GetCreatureNode(c), slot = cv?.slot;
        if (!slot) targets.delete(c);
        else if (x >= slot.x - slot.w / 2) { targets.delete(c); onHit?.Call(cv); }
      }
      if (!targets.size) elapsed += dt;
      if (y >= ground) {
        if (!landed) { landed = true; v.restart(slams); }
        vy *= -.33; y = ground;
        if (Math.abs(vy) < 1) gravity = vy = 0;
      }
      v.root.position.set(x, y);
      if (landed) for (const p of slams) v.node(p).position.set((960-x)/scale, (ground-y)/scale);
      if (elapsed <= 1) return true;
      node.QueueFree(); return false;
    });
  });
  n.Connect = (name: string, callable: any) => { if (name === 'HitCreature') onHit = callable; return 0; };
  n.ToSignal = (_source: any, name: string) => name === 'Finished' ? finished.Task : $.nextFrame();
  n.$onExit.push(() => finished.TrySetResult());
  return n;
};

function burst(v: SceneVfx, group: string) {
  for (const [path, emitter] of v.ps) if (path === group || path.startsWith(group + '/')) emitter.restart();
}
// WebTween property paths address Godot properties. Drive the Pixi display's opacity directly.
function opacity(tween: InstanceType<typeof $.WebTween>, display: Container, from: number, to: number, duration: number) {
  return tween.TweenMethod((alpha: number) => { display.alpha = alpha; }, from, to, duration);
}
function fade(node: VfxNode, scene: SceneVfx, path: string, to: number, duration: number) {
  const target = scene.node(path);
  const t = new $.WebTween();
  opacity(t, target, target.alpha, to, duration);
  node.$onExit.push(() => t.Kill());
}

N('Vfx.NGrandFinaleVfx').Create = (target: any) => {
  const pos = actor(target)?.VfxSpawnPosition ?? target;
  if (G.TestMode.IsOn || pos?.X == null) return null;
  return new VfxNode(async n => {
    const v = await n.scene('scenes/vfx/vfx_grand_finale.tscn');
    if (!v) return;
    const fields = v.s.exports!;
    for (const path of [fields._anticipationParticles, fields._slashParticles, fields._endParticles]) v.node(path).position.set(pos.X, pos.Y);
    v.node(fields._spotlightParticles).position.set(960, edge.t);
    v.node(fields._spotlight).alpha = 0;
    fade(n, v, fields._spotlight, 1, 1);
    burst(v, fields._spotlightParticles);
    await wait(1.25); if (n.$freed) return;
    burst(v, fields._anticipationParticles);
    await wait(.25); if (n.$freed) return;
    burst(v, fields._slashParticles);
    await wait(.125); if (n.$freed) return;
    N('NGame').Instance.ScreenShake(4, 2);
    await wait(.0125); if (n.$freed) return;
    burst(v, fields._endParticles);
    fade(n, v, fields._spotlight, 0, .5);
    await wait(2); n.QueueFree();
  });
};
N('Vfx.NGrandFinaleImpactVfx').Create = (target: any, ground?: any) => {
  const creature = actor(target), pos = creature?.VfxSpawnPosition ?? target;
  ground ??= creature?.GetBottomOfHitbox();
  if (G.TestMode.IsOn || !ground || pos?.X == null) return null;
  return new VfxNode(async n => {
    const v = await n.scene('scenes/vfx/vfx_grand_finale_impact.tscn');
    if (!v) return;
    const { _centerParticles, _groundParticles } = v.s.exports!;
    v.node(_centerParticles).position.set(pos.X, pos.Y);
    v.node(_groundParticles).position.set(ground.X, ground.Y);
    burst(v, _centerParticles); burst(v, _groundParticles);
    await wait(2); n.QueueFree();
  });
};
N('Vfx.NSplashVfx').Create = (pos: any, color: any) => G.TestMode.IsOn ? null : new VfxNode(async n => {
  playCombatVfx('vfx/vfx_splash', pos.X, pos.Y, [color.R, color.G, color.B, color.A]);
  await wait(2); n.QueueFree();
});

N('Vfx.NTestSubjectBurnVfx').Create = () => G.TestMode.IsOn ? null : new VfxNode(async n => {
  const v = await n.scene('scenes/vfx/monsters/test_subject_burn_vfx.tscn');
  if (!v) return;
  v.root.position.set(edge.l, edge.t);
  v.root.scale.set(view.w / 1920, view.h / 1080);
  v.root.alpha = 0;
  const t = new $.WebTween();
  n.$onExit.push(() => t.Kill());
  t.TweenInterval(.25); opacity(t, v.root, 0, 1, .3); t.TweenInterval(.1);
  opacity(t, v.root, 1, .5, .15); opacity(t, v.root, .5, 1, .25);
  t.TweenInterval(.35); opacity(t, v.root, 1, 0, .3);
  t.whenFinished(() => n.QueueFree());
});

let doom: VfxNode | null = null, doomTween: any;
function replayDoom(root: Container, n: VfxNode) {
  doomTween?.Kill();
  doomTween = new $.WebTween();
  opacity(doomTween, root, root.alpha, 1, 1).SetTrans(5).SetEase(1);
  doomTween.TweenInterval(1.2); opacity(doomTween, root, 1, 0, .5);
  doomTween.whenFinished(() => n.QueueFree());
}
N('Vfx.NDoomOverlayVfx').GetOrCreate = () => {
  if (G.TestMode.IsOn) return null;
  if (doom && !doom.$freed) {
    if (doom.view instanceof SceneVfx) replayDoom(doom.view.root, doom);
    return doom;
  }
  doom = new VfxNode(async n => {
    const v = await n.scene('scenes/vfx/doom_overlay_vfx.tscn', undefined, undefined, activeStage?.root);
    if (!v) return;
    v.root.position.set(edge.l, edge.t);
    const rect = v.s.items.find(i => i.k === 'rect');
    if (rect?.w && rect?.h) v.root.scale.set(view.w / rect.w, view.h / rect.h);
    v.root.alpha = 0;
    replayDoom(v.root, n);
  });
  doom.$onExit.push(() => { doomTween?.Kill(); doom = null; });
  return doom;
};

N('Vfx.PlayerFullscreenHealVfx').Play = (player: any, amount: number, container: any) => {
  if (G.TestMode.IsOn || amount < 1 || !container) return;
  const strength = 1 - (1 - amount / player.Creature.MaxHp) ** 2;
  const green = G.StsColors.green;
  const tint = new $.Color(green.R, green.G, green.B, Math.max(.4, strength * .8));
  // Rest-site and merchant backgrounds share the global effects canvas. Event portraits have their own effects layer.
  const parent = container.layer ? container : N('NRun').Instance.GlobalUi.AboveTopBarVfxContainer;
  const vignette = N('Vfx.NSmokyVignetteVfx').Create(tint, new $.Color(0, 1, 0, .33));
  attach(parent, vignette);
  const origin = ui.room;
  const beams = new VfxNode(async n => {
    const v = await n.scene('scenes/vfx/vfx_cross_heal_fullscreen.tscn', { beam: { amount: Math.round(strength * 40 + 10), ext: [view.w / 2, view.h / 2] } });
    if (!v) return;
    v.root.position.set(960, 540);
    v.restart(['beam']);
    await v.p('beam')?.whenDone();
    n.QueueFree();
  });
  attach(parent, beams);
  $.onFrame(() => {
    if (ui.room !== origin) { beams.QueueFree(); vignette?.QueueFree(); }
    return !beams.$freed || (vignette && !vignette.$freed);
  });
};

N('Vfx.NByrdpipReadyToEvolveVfx').Create = (player: any) => {
  if (G.TestMode.IsOn || G.NonInteractiveMode.IsActive || player.GetRelic(G.Byrdpip_Relics)?.SwoopsPlayed !== 5) return null;
  const pet = player.PlayerCombatState?.GetPet(G.Byrdpip_Monsters);
  const sp = activeStage?.actors.get(pet)?.spine;
  if (!pet || !sp) return null;
  const id = G.CombatManager.Instance.CurrentCombatId;
  return new VfxNode(n => {
    let attack: any;
    const listener = {
      start(entry: any) {
        if (entry.animation?.name !== 'attack') return;
        if (attack) n.QueueFree(); else attack = entry;
      },
      complete(entry: any) {
        if (attack !== entry) return;
        const cm = G.CombatManager.Instance;
        n.QueueFree();
        if (cm.IsCurrentLiveCombat(id) && !cm.IsEnding) G.TalkCmd.Play(new G.LocString().$ctor_LocString('relics', 'BYRDPIP.readyToEvolve'), pet, N('Vfx.VfxColor').Green);
      },
      interrupt(entry: any) {
        // Spine starts mixing to the queued idle just before completing the attack.
        if (entry === attack && !entry.isComplete() && (!entry.next || entry.next !== entry.mixingTo)) n.QueueFree();
      },
      end(entry: any) { if (entry === attack) n.QueueFree(); },
    };
    sp.state.addListener(listener);
    n.$onExit.push(() => sp.state.removeListener(listener));
  });
};
N('Vfx.Utilities.NByrdineAttackVfx').Create = (creature: any) => {
  if (G.TestMode.IsOn) return null;
  const n = new VfxNode(async n => {
    const scene = await loadScene('scenes/vfx/monsters/byrdine_overlay_vfx.tscn');
    const layer = activeStage?.root;
    if (!scene || !layer || n.$freed) { n.QueueFree(); return; }
    const v = new SceneVfx(scene, {}, {}, (_, sp) => {
      const owner = creature.PetOwner, relic = owner?.GetRelic(G.Byrdine);
      const skin = new Skin('attack');
      const char = owner?.Character.Id.Entry.toLowerCase();
      const eye = sp.skeleton.data.findSkin('eye/' + (char === 'necrobinder' ? 'necro' : char)) ?? sp.skeleton.data.findSkin('eye/ironclad');
      for (const s of [eye, sp.skeleton.data.findSkin(relic?.Hair ?? '')]) if (s) skin.addSkin(s);
      sp.skeleton.setSkin(skin); sp.skeleton.setSlotsToSetupPose();
      sp.state.setAnimation(0, 'attack_overlay', false).listener = { complete: () => n.QueueFree() };
    });
    n.view = v;
    v.root.position.set(960, 540);
    layer.addChild(v.root);
  });
  attach(creature.GetVfxContainer(), n);
  return n;
};

N('Vfx.NMonsterDeathVfx').Create = (nodes: any[]) => {
  if (G.TestMode.IsOn || !nodes.length) return null;
  const stage = activeStage;
  const creatures = Array.from(nodes, node => { node.groupDeath = true; return node.Entity; });
  return { PlayVfx: () => stage?.dissolveGroup(creatures) };
};
