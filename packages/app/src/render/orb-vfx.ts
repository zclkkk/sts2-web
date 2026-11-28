import { Container, MeshRope, Point } from 'pixi.js';
import { $ } from '../game';
import { combatVfxRoot, playCombatVfx } from './cardfx';
import { followParticles, loadScene, sceneTexture } from './scene';

type Position = { X: number; Y: number };
const between = ([a, b]: number[]) => a + Math.random() * (b - a);
const choose = (curves: number[][]) => curves[Math.round(Math.random() * (curves.length - 1))];
function sample(curve: number[], progress: number) {
  const x = Math.min(1, Math.max(0, progress)) * (curve.length - 1);
  const i = Math.floor(x);
  return curve[i] + ((curve[i + 1] ?? curve[i]) - curve[i]) * (x - i);
}

// NShaker interpolates between successive offsets on the orb spine only.
const shaking = new WeakMap<Container, () => void>();
const shakers: Record<string, [number, number, number, number]> = {
  lightning: [10, 5, .02, .4], frost: [10, 10, .05, .5], glass: [10, 5, .01, .5],
  dark: [15, 5, .025, .55], plasma: [10, 5, .02, .5],
};
export function shakeOrb(sprite: Container, kind: string, strength: number) {
  const spine = sprite.getChildByLabel('SpineSkeleton', true);
  if (!spine || !shakers[kind]) return;
  shaking.get(spine)?.();
  const [distance, degrees, period, duration] = shakers[kind];
  const from = new Point(), to = new Point();
  let fromAngle = 0, toAngle = 0, remaining = 0, time = 0;
  const stop = $.onFrame((dt: number) => {
    if (spine.destroyed) return false;
    time += dt;
    if (time >= duration) {
      spine.position.set(0); spine.rotation = 0;
      return false;
    }
    const t = time / duration;
    const amount = strength * (t < .5 ? 1 - Math.sin(Math.PI * t) / 2 : Math.cos(Math.PI * (t - .5)) / 2);
    if (remaining <= 0) {
      from.copyFrom(to); fromAngle = toAngle;
      const angle = Math.random() * Math.PI * 2, radius = Math.random() * distance * amount;
      to.set(Math.cos(angle) * radius, Math.sin(angle) * radius);
      toAngle = between([-degrees, degrees]) * Math.PI / 180;
      remaining = period;
    }
    remaining = Math.max(0, remaining - dt);
    const weight = 1 - remaining / period;
    spine.position.set(from.x + (to.x - from.x) * weight, from.y + (to.y - from.y) * weight);
    spine.rotation = fromAngle + (toAngle - fromAngle) * weight;
  });
  shaking.set(spine, stop);
}

/** NVfxProjectileHandler uses its scene's movement curve and height along the path normal. */
export async function orbProjectile(kind: 'dark' | 'plasma', start: Position, target: Position, delay = 0) {
  const room = combatVfxRoot();
  if (!room) return;
  const path = 'scenes/vfx/orbs/' + kind + '/vfx_' + kind + (kind === 'dark' ? '_orb_evoke_projectile' : '_orb_projectile');
  const [handler, scene, texture] = await Promise.all([
    loadScene(path + '_handler.tscn'), loadScene(path + '.tscn'),
    kind === 'plasma' ? sceneTexture('images/vfx/orbs/plasma_orb_particle.png') : null,
  ]);
  if (!handler?.exports || !scene || room.destroyed) return;
  const props = handler.exports, movement = choose(props._movementCurves), height = choose(props._pathHeightOffsets);
  const duration = between(props._travelTimeRange), offset = between(props._heightOffsetRange);
  const angle = Math.random() * 2 * Math.PI, radius = kind === 'plasma' ? between([2, 5]) : 0;
  const x = start.X + Math.cos(angle) * radius, y = start.Y + Math.sin(angle) * radius;
  const dx = target.X - x, dy = target.Y - y;
  const normal = (dx > 0 ? -offset : offset) / (Math.hypot(dx, dy) || 1);
  const pointAt = (time: number) => {
    const along = sample(movement, time / duration), side = sample(height, time / duration) * normal;
    return { x: x + dx * along + dy * side, y: y + dy * along - dx * side };
  };
  const root = new Container();
  room.addChild(root);
  let position = pointAt(0), rotation = 0, elapsed = -delay, landed = false;
  const emitters = scene.items.filter(it => it.k === 'particles').map(it => {
    const emitter = followParticles(it, () => [position.x, position.y, rotation, 1]);
    root.addChild(emitter.view);
    return emitter;
  });
  // The plasma scene draws one 50px additive Line2D with a 0.1s point lifetime.
  const points = Array.from({ length: 12 }, () => new Point(x, y));
  const trail = texture && new MeshRope({ texture, points, width: 50 });
  if (trail) {
    trail.tint = 0xffd499;
    trail.blendMode = 'add';
    root.addChild(trail);
  }
  $.onFrame((dt: number) => {
    if (root.destroyed) return false;
    elapsed += dt;
    root.visible = elapsed >= 0;
    if (elapsed < 0) return;
    const next = pointAt(elapsed);
    if (!landed) rotation = Math.atan2(next.y - position.y, next.x - position.x);
    position = next;
    if (trail) points.forEach((p, i) => {
      const at = pointAt(elapsed - .1 * (1 - i / (points.length - 1)));
      p.set(at.x, at.y);
    });
    if (!landed && elapsed >= duration) {
      landed = true;
      for (const emitter of emitters) emitter.stop();
      playCombatVfx(props._impactParticlesScenePath, target.X, target.Y);
    }
    if (elapsed >= duration + (trail ? .1 : 2)) {
      root.destroy({ children: true });
      return false;
    }
  });
}
