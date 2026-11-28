import { Container, Matrix, Sprite } from 'pixi.js';
import { type Spine } from '@esotericsoftware/spine-pixi-v8';
import { $, N } from '../game';
import { view } from '../view';
import type { SpineNodes } from './spine-nodes';
import { godotNoise } from './noise';
import { type SceneData, particleItem, sceneTexture } from './scene';

const rigs = new WeakMap<Container, CreatureRig>();
export const rigFor = (root?: Container) => root && rigs.get(root);
const vec = (x: number, y: number) => new $.Vector2(x, y);
type Item = {data: any; display: Container; particles?: Container; scaleX: number; scaleY: number};
const room = () => N('Rooms.NCombatRoom').Instance;

// Rules can set the spawn position before the asynchronous Spine/scene loader finishes.
export function delayedControl(path: string, owner: any, resolve: () => CreatureRig | undefined) {
  type Handle = ReturnType<CreatureRig['handle']>;
  const pending: ((h:Handle)=>void)[] = [];
  const run = (action:(h:Handle)=>void) => {
    const rig=resolve();
    if (rig) { action(rig.handle(path)); return; }
    if (!pending.length) $.onFrame(() => {
      if (owner.$freed) { pending.length=0; return false; }
      const rig=resolve();
      if (!rig) return true;
      const handle=rig.handle(path);
      for (const fn of pending.splice(0)) fn(handle);
      return false;
    });
    pending.push(action);
  };
  return {
    get Position() { return resolve()?.handle(path).Position ?? vec(0,0); },
    set Position(p:any) { run(h => { h.Position=p; }); },
    get GlobalPosition() { return resolve()?.handle(path).GlobalPosition ?? owner.GlobalPosition; },
    set GlobalPosition(p:any) { run(h => { h.GlobalPosition=p; }); },
    get Scale() { return resolve()?.handle(path).Scale ?? vec(1,1); },
    set Scale(p:any) { run(h => { h.Scale=p; }); },
    CreateTween: () => new $.WebTween(),
    SetSelfModulate: (c:any) => run(h=>h.SetSelfModulate(c)),
    SetVisible: (b:boolean) => run(h=>h.SetVisible(b)),
    SetTarget: (c:any) => run(h=>h.SetTarget(c)),
    Fire: () => run(h=>h.Fire()),
    AttackShake: () => run(h=>h.AttackShake()),
    Regenerate: () => run(h=>h.Regenerate()),
  };
}

// NDecimillipedeSegmentDriver.AttackShake uses three consecutive sine-in-out tweens.
function segmentStrikeOffset(t: number) {
  const ease = (fraction: number) => (1 - Math.cos(Math.PI * fraction)) / 2;
  if (t < .4) return -100 * ease(t / .4);
  if (t < .5) return -100 + 200 * ease((t - .4) / .1);
  if (t < 1.25) return 100 * (1 - ease((t - .5) / .75));
  return 0;
}

export class CreatureRig {
  private items = new Map<string, Item>();
  private target: any;
  private beamAge = Infinity;
  private regenAge = Infinity;
  private shrinking = false;
  private steamDead = false;
  private age = 0;
  private burningAt = -Infinity;
  private burnSpines: Spine[] = [];
  private trail?: Container;
  private points: {x:number;y:number}[] = [];
  private casting = false;
  burnSpine(sp: Spine) { this.burnSpines.push(sp); sp.state.setAnimation(0,'empty',true); }

  private strikes = new Map<string, number>();
  private noise = godotNoise({ noise_type: 3, frequency: 1 });
  constructor(readonly root: Container, readonly sp: Spine, readonly scene: SceneData, private scripts: string[], readonly nodes: SpineNodes) {
    rigs.set(root, this);
    if (scripts.includes('NSnappingJaxfruitVfx')) {
      const trail = this.trail = new Container();
      root.addChild(trail);
      void sceneTexture('images/packed/vfx/trail2.png').then(t => {
        if (!t || trail.destroyed) return;
        for (let i=0; i<9; i++) { const line=new Sprite(t); line.anchor.set(0,.5); line.blendMode='add'; trail.addChild(line); }
      });
    }
    sp.state.addListener({event: (_, ev) => this.event(ev.data.name),
      start: entry => { if (scripts.includes('NSnappingJaxfruitVfx') && entry.animation?.name !== 'attack') this.projectile(false); }});
    $.onFrame((dt:number) => {
      if (sp.destroyed || root.destroyed) return false;
      this.age += dt;
      if (scripts.includes('NDecimillipedeSegmentDriver')) this.moveSegments();
      if (this.trail) this.updateTrail();
      if (this.age-this.burningAt < 3) this.updateBurn();
      if (this.beamAge < 1) this.updateBeam(dt);
      if (this.regenAge < 1.25) this.updateSprays(dt);
      return true;
    });
  }
  add(data: any, display: Container) {
    this.items.set(data.p, {data, display, particles: data.k === 'particles' ? display.children[0] : undefined,
      scaleX: display.scale.x, scaleY: display.scale.y});
    if (data.p.startsWith('Visuals/Beam/') || data.p.includes('/ProjectileAttachBone/') || data.k === 'strip' || /^BurnFire/.test(data.p)) display.visible = false;
  }
  private emit(item: Item, on: boolean, overrides?: any) {
    const old = item.particles as any;
    if (!on) { if (old?.emitter) old.emitter.emitting = false; else old?.destroy({children:true}); return; }
    old?.destroy({children:true});
    const d = particleItem({...item.data, ...overrides, m:[1,0,0,1,0,0]}, true);
    item.display.addChild(d);
    item.particles = d;
  }
  private updateTrail() {
    const trail=this.trail!;
    trail.visible=this.casting;
    if (!this.casting) return;
    const b=this.sp.skeleton.findBone('plasma_ball_attach');
    if (!b) return;
    this.points.push(this.root.toLocal({x:b.worldX,y:b.worldY},this.sp));
    if (this.points.length>10) this.points.shift();
    trail.children.forEach((child,i) => {
      const line=child as Sprite, a=this.points[i], b=this.points[i+1];
      line.visible=!!b;
      if (!b) return;
      const t=(i+1)/10;
      line.position.copyFrom(a); line.rotation=Math.atan2(b.y-a.y,b.x-a.x);
      line.width=Math.hypot(b.y-a.y,b.x-a.x); line.height=80*Math.abs(this.sp.scale.y)*(.6+.4*t);
      line.tint=[.29*t,.0676*t,.0638*t];
    });
  }
  private projectile(on: boolean) {
    this.casting=on;
    this.points=[];
    for (const [p, it] of this.items) if (p.includes('/ProjectileAttachBone/')) {
      it.display.visible = on;
      if (it.data.k === 'particles') this.emit(it,on);
    }
  }
  private event(name: string) {
    if ((name === 'start_cast' && this.scripts.includes('NMyteVfx')) ||
        (name === 'cast_start' && this.scripts.includes('NSnappingJaxfruitVfx'))) {
      const pos = room()?.GetCreatureNode(this.target)?.GlobalPosition;
      if (pos) this.setWorld('Visuals/TargetBone', vec(pos.X, pos.Y - (name === 'start_cast' ? 150 : 130)));
      if (name === 'cast_start') this.projectile(true);
    } else if (name === 'cast_end') this.projectile(false);
    if (this.scripts.includes('NTestSubjectVfx')) {
      if (name === 'start_burn_vfx') {
        this.burningAt=this.age;
        for (const sp of this.burnSpines) if (!sp.destroyed) sp.state.setAnimation(0,'burn',false);
      }
      for (const [path,it] of this.items) {
        if (it.data.k !== 'particles') continue;
        const pair = /NeckParticles$/.test(path) ? ['neck_explode'] : /DizzyPaticles$/.test(path) ? ['start_dizzies','end_dizzies'] :
          path === 'EmberParticles' ? ['start_embers'] : path === 'FlameParticles' ? ['start_flames','end_flames'] :
          path.startsWith('BurnParticleContainer/') ? ['start_burn_vfx','end_burn_vfx'] : [];
        if (pair.includes(name)) this.emit(it,pair[0] === name);
      }
    }
    if (this.scripts.includes('NDecimillipedeSegmentVfx')) {
      if (name === 'suck_complete') { this.regenAge = 0; this.shrinking = true; }
      if (name === 'explode') for (const it of this.items.values()) if (/flakeparts/i.test(it.data.p)) this.emit(it,true,{grav:[0,300],vel:[400,600]});
    }
    if (this.scripts.includes('NWaterfallGiantVfx')) this.steam(name);
  }
  private steam(name: string) {
    if (name === 'explode') this.steamDead = true;
    if (name === 'clear_death_steam' || name === 'waterfall_start') this.steamDead = false;
    const toggle = /^steam_([1235])_(start|end)$/.exec(name);
    const level = /^buildup([123])$/.exec(name);
    for (const [p,it] of this.items) {
      const id = /steamParticles(\d)$/.exec(p)?.[1];
      const leak = p.includes('steamLeakParticles');
      if ((name === 'explode' && (id || leak)) || (name === 'clear_death_steam' && id && +id >= 3)) {
        it.display.visible = false; this.emit(it,false);
      } else if (id && toggle && (id === toggle[1] || (+toggle[1] >= 3 && +id === +toggle[1]+1))) {
        it.display.visible = true; this.emit(it,toggle[2] === 'start');
      } else if (level && leak && !this.steamDead) {
        const i = +level[1]-1;
        it.display.visible = true; this.emit(it,true,{amount:[10,20,28][i],life:[.37,.75,1.2][i],scale:[[.2,.4],[.3,.6],[.4,.8]][i]});
      } else if (name.startsWith('waterfall_') && /\/(MistParticles|Droplets|MouthDroplets)$/.test(p)) this.emit(it,name === 'waterfall_start');
    }
  }
  private updateBurn() {
    const age=this.age-this.burningAt;
    for (const [path,it] of this.items) if (/^BurnFire[123]$/.test(path)) {
      const i=Number(path.at(-1))-1, grow = i===2 ? .3 : .2;
      const t=Math.max(0,Math.min(1,(age-1.6+.1*i)/.8));
      const k=Math.max(0,Math.min(1,(age-grow)/.1))*(1-t*t);
      it.display.visible=age>=grow && t<1;
      it.display.scale.set(it.scaleX*k+.2*t*t,it.scaleY*k);
    }
  }
  // NCubexConstructVfx forwards laser_start/end to the instanced NLaserVfx.
  bindLaser(laser: Spine, path: string) {
    const control = this.nodes.controls.get(path + '/TargetingBone');
    if (!control || !laser.parent) return;
    const origin = laser.parent.position.clone();
    laser.parent.scale.set(1 / this.sp.scale.x, 1 / this.sp.scale.y);
    laser.visible = false;
    let tween: any;
    this.sp.state.addListener({event: (_, event) => {
      const name = event.data.name;
      if (laser.destroyed || !['laser_start','laser_end'].includes(name)) return;
      const start = name === 'laser_start';
      tween?.Kill();
      const target = this.handle(path + '/TargetingBone');
      if (start) {
        laser.visible = true;
        laser.tint = 0xffffff;
        laser.state.setAnimation(0,'animation',true);
        target.Position = vec(0,0);
      }
      tween = new $.WebTween();
      tween.TweenProperty(target,'position',start ? vec(origin.x-3000,this.sp.y) : vec(origin.x,origin.y),.15)
        .SetTrans(5).SetEase(start ? 1 : 0);
      if (start) {
        const color = {get Fade() {return laser.tint === 0xffffff ? 1 : 0;},
          set Fade(v: number) {if (!laser.destroyed) laser.tint = [1,v,v];}};
        tween.TweenProperty(color,'fade',0,.2);
      } else tween.TweenCallback(() => {if (!laser.destroyed) laser.visible = false;});
    }});
    laser.once('destroyed', () => tween?.Kill());
  }
  private moveSegments() {
    for (const [path, control] of this.nodes.controls) {
      const data = this.scene.rig![path];
      if (!data.segment) continue;
      const base = data.m, left = data.segment === 'left';
      const t = this.age * (left ? .1 : .05) + (left ? .25 : 0), amplitude = left ? 250 : 300;
      control.position.set(base[4] + this.noise.get2d(t, 0) * amplitude + segmentStrikeOffset(this.age - (this.strikes.get(path) ?? -Infinity)),
        base[5] + this.noise.get2d(t + .25, 0) * amplitude);
    }
  }
  private updateBeam(dt: number) {
    this.beamAge += dt;
    const t = this.beamAge;
    const scale = t < .38 ? 4 - 3*Math.pow(2,-10*t/.38) : 4 - 3.5*Math.pow(2,10*((t-.38)/.6-1));
    const base = this.scene.nodes['Visuals/Beam'];
    if (!base) return;
    const beam = new Matrix(...base as [number,number,number,number,number,number]);
    for (const it of this.items.values()) if (it.data.p.startsWith('Visuals/Beam/')) {
      const original = new Matrix(...it.data.m as [number,number,number,number,number,number]);
      const rel = beam.clone().invert().append(original);
      if (it.data.k === 'tex') { rel.a *= 1+(Math.random()-.5)*.1; rel.d *= 1+(Math.random()-.5)*.9; }
      it.display.setFromMatrix(beam.clone().append(new Matrix().scale(scale,1).rotate((2*(1-Math.min(t/.8,1))**3-1)*Math.PI/180)).append(rel));
      it.display.visible = t < .98; it.display.alpha = .8 + .2*Math.random();
      if (!it.display.visible && it.data.k === 'particles') this.emit(it,false);
    }
  }
  private updateSprays(dt:number) {
    this.regenAge += dt;
    for (const it of this.items.values()) if (it.data.k === 'strip') {
      const mesh=it.display.children[0] as any;
      if (mesh?.group) {
        mesh.group.uniforms.direction=-1;
        mesh.group.uniforms.opacity=.5+.4*Math.min(1,this.regenAge/.3);
        mesh.group.update();
      }
      const t = Math.min(this.regenAge / (this.shrinking ? 1.1 : .75), 1);
      const k = this.shrinking ? 1-t*t : 1-Math.pow(2,-10*t);
      it.display.visible = !this.shrinking || t < 1;
      it.display.scale.set(it.scaleX*k,it.scaleY*k);
    }
  }
  setWorld(path:string, pos:any) {
    const control = this.nodes.controls.get(path);
    if (control?.parent) control.position.copyFrom(control.parent.toLocal({x:pos.X+view.ox,y:pos.Y+view.oy}));
  }
  handle(path:string) {
    const rig = this;
    const control = this.nodes.controls.get(path) ?? this.items.get(path)?.display;
    return {
      get Position() { return vec(control?.x ?? 0, control?.y ?? 0); },
      set Position(v:any) { control?.position.set(v.X,v.Y); },
      get GlobalPosition() { const g=control?.getGlobalPosition() ?? rig.sp.getGlobalPosition(); return vec(g.x-view.ox,g.y-view.oy); },
      set GlobalPosition(v:any) { rig.setWorld(path,v); },
      get Scale() { return vec(control?.scale.x ?? 1,control?.scale.y ?? 1); },
      set Scale(v:any) { control?.scale.set(v.X,v.Y); },
      CreateTween() { return new $.WebTween(); },
      SetSelfModulate(c:any) { rig.sp.alpha=c.A; rig.sp.tint=[c.R,c.G,c.B]; },
      SetVisible(v:boolean) { const it=rig.items.get(path); if(it) it.display.visible=v; },
      SetTarget(c:any) { rig.target=c; },
      Fire() { rig.beamAge=0; for (const it of rig.items.values()) if (it.data.p.endsWith('/StaticParticles')) rig.emit(it,true); rig.updateBeam(0); },
      AttackShake() { rig.strikes.set(path,rig.age); },
      Regenerate() { rig.shrinking=false; rig.regenAge=0; rig.updateSprays(0); },
    };
  }
}
