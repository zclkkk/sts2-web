import { Container, Matrix, Sprite } from 'pixi.js';
import type { Spine } from '@esotericsoftware/spine-pixi-v8';
import { $, N } from '../game';
import { view } from '../view';
import { godotNoise } from './noise';
import { type SceneData, particleItem, sceneTexture } from './scene';

const rigs = new WeakMap<Container, CreatureRig>();
export const rigFor = (root?: Container) => root && rigs.get(root);
const vec = (x: number, y: number) => new $.Vector2(x, y);
type Driver = {bone: string; pos: number[]; scale: number[]};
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

export class CreatureRig {
  private items = new Map<string, Item>();
  private shifts = new Map<string, {X:number; Y:number}>();
  private sizes = new Map<string, {X:number; Y:number}>();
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
  constructor(readonly root: Container, readonly sp: Spine, readonly scene: SceneData, private scripts: string[]) {
    rigs.set(root, this);
    if (scripts.includes('NSnappingJaxfruitVfx')) {
      const trail = this.trail = new Container();
      root.addChild(trail);
      void sceneTexture('images/packed/vfx/trail2.png').then(t => {
        if (!t || trail.destroyed) return;
        for (let i=0; i<9; i++) { const line=new Sprite(t); line.anchor.set(0,.5); line.blendMode='add'; trail.addChild(line); }
      });
    }
    const before = sp.beforeUpdateWorldTransforms;
    sp.beforeUpdateWorldTransforms = x => { before(x); this.updateBones(); };
    sp.state.addListener({event: (_, ev) => this.event(ev.data.name),
      start: entry => { if (scripts.includes('NSnappingJaxfruitVfx') && entry.animation?.name !== 'attack') this.projectile(false); }});
    $.onFrame((dt:number) => {
      if (sp.destroyed || root.destroyed) return false;
      this.age += dt;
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
  private updateBones() {
    for (const [path,data] of Object.entries(this.scene.drivers ?? {})) {
      const b = this.sp.skeleton.findBone(data.bone);
      if (!b) continue;
      let x = data.pos[0], y = data.pos[1];
      if (path.includes('SegmentDriver') || path.includes('/SegmentDriver/')) {
        const left = path.includes('Left') || data.bone.includes('link_l');
        const time = this.age * (left ? .1 : .05) + (left ? .25 : 0), mag = left ? 250 : 300;
        const at = this.strikes.get(path.slice(0,path.lastIndexOf('/'))) ?? -Infinity;
        const t = this.age - at;
        const ease = (u:number) => (1-Math.cos(Math.PI*u))*.5;
        x += this.noise.get2d(time,0)*mag + (t < .4 ? -100*ease(t/.4) : t < .5 ? -100+200*ease((t-.4)/.1) : t < 1.25 ? 100*(1-ease((t-.5)/.75)) : 0);
        y += this.noise.get2d(time+.25,0)*mag;
      }
      const local = this.shifts.get(path);
      const parent = b.parent;
      const point = {x:local?.X ?? x, y:local?.Y ?? y};
      if (parent && Math.abs(parent.a*parent.d-parent.b*parent.c) > .00001) parent.worldToLocal(point as any);
      b.x = point.x; b.y = point.y;
      const scale = this.sizes.get(path);
      if (scale) { b.scaleX = scale.X; b.scaleY = scale.Y; }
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
    const p = this.sp.toLocal({x:pos.X+view.ox,y:pos.Y+view.oy});
    this.shifts.set(path,vec(p.x,p.y));
  }
  handle(path:string) {
    const rig = this;
    const driver: Driver | undefined = this.scene.drivers?.[path];
    return {
      get Position() { return rig.shifts.get(path) ?? vec(driver?.pos[0] ?? 0,driver?.pos[1] ?? 0); },
      set Position(v:any) { rig.shifts.set(path,v); },
      get GlobalPosition() { const p=this.Position, g=rig.sp.toGlobal({x:p.X,y:p.Y}); return vec(g.x-view.ox,g.y-view.oy); },
      set GlobalPosition(v:any) { rig.setWorld(path,v); },
      get Scale() { return rig.sizes.get(path) ?? vec(driver?.scale[0] ?? 1,driver?.scale[1] ?? 1); },
      set Scale(v:any) { rig.sizes.set(path,v); },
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
