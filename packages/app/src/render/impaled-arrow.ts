import { Container, Sprite } from 'pixi.js';
import { Spine } from '@esotericsoftware/spine-pixi-v8';
import { $, G } from '../game';
import { animate } from './canvas';
import { loadScene, sceneTexture } from './scene';
import type { CombatStage } from './stage';

function backgroundBody(root: Container, slot: string): Spine | undefined {
  if (root instanceof Spine && root.skeleton.findSlot(slot)) return root;
  for (const child of root.children) {
    const body = backgroundBody(child, slot);
    if (body) return body;
  }
}

function slotContainer(body: Spine, name: string) {
  const existing = body.getSlotObject(name);
  if (existing) return existing;
  const group = new Container();
  body.addSlotObject(name, group);
  return group;
}

/** NImpaledArrowVfx. Both halves share an arrow slot's lifetime, including on creatures without Spine markers. */
export function impaleArrow(stage: CombatStage, target: any, slot: any) {
  const actor = stage.actors.get(target);
  if (!actor) return;
  const anchor = new Container({ label: 'ImpaledArrowVfx' });
  actor.root.addChild(anchor);
  const front = new Sprite({ label: 'ArrowFg' }), back = new Sprite({ label: 'ArrowBg' });
  const arrows = target.GetPower$_T1(G.ImpaledPower)?.Arrows;
  const count = arrows?.Count ?? arrows?.length ?? 0;
  const offset = [[0, 0, 0], [15, 5, -20], [-15, 5, 20]][count % 3];
  let slotFront: Container | null = null;
  let retrieving = false;

  const retrieve = () => {
    if (retrieving || anchor.destroyed) return;
    retrieving = true;
    G.SfxCmd.Play$2('event:/sfx/characters/fool/fool_dislodge');
    const from = stage.root.toLocal((slotFront ?? anchor).getGlobalPosition());
    stage.root.reparentChild(anchor);
    anchor.position.copyFrom(from);
    if (back.parent) anchor.reparentChild(back);
    if (front.parent) anchor.reparentChild(front);
    anchor.label = 'ImpaledArrowVfxFading';
    const owner = stage.view.creatures.get(slot.owner.Creature)?.VfxSpawnPosition;
    const initialAngle = anchor.angle;
    let t = 0;
    animate(dt => {
      if (anchor.destroyed) return false;
      t += dt;
      if (owner) {
        const f = Math.min(1, t / .5);
        anchor.x = from.x + (owner.X - from.x) * f;
        anchor.angle = initialAngle + (-540 - initialAngle) * f;
        const peak = owner.Y - 500;
        anchor.y = t < .25 ? from.y + (peak - from.y) * Math.sin(Math.PI / 2 * t / .25)
          : owner.Y - 500 * Math.cos(Math.PI / 2 * Math.min(1, (t - .25) / .175));
        anchor.alpha = Math.min(1, Math.max(0, (.5 - t) / .1));
      } else anchor.alpha = Math.max(0, 1 - t / .2);
      if (t < (owner ? .5 : .2)) return true;
      anchor.destroy({ children: true });
      return false;
    });
  };
  slot.ArrowStatusUpdated = $.dcombine(slot.ArrowStatusUpdated, retrieve);
  anchor.once('destroyed', () => {
    slot.ArrowStatusUpdated = $.dremove(slot.ArrowStatusUpdated, retrieve);
    for (const sprite of [back, front]) if (!sprite.destroyed) sprite.destroy();
  });

  void Promise.all([sceneTexture('images/vfx/arrow_fg.png'), sceneTexture('images/vfx/arrow_bg.png'), loadScene(actor.key)])
    .then(([fg, bg, scene]) => {
      if (anchor.destroyed || retrieving || !fg || !bg) return;
      front.texture = fg; back.texture = bg;
      for (const half of [front, back]) {
        half.anchor.set(.5);
        half.width = 501 * .75; half.height = 182 * .75;
      }
      const monster = target.Monster?.Id.Entry;
      const special = monster === 'CRUSHER' || monster === 'ROCKET';
      const suffix = monster === 'CRUSHER' ? '2' : '';
      const frontName = 'ARROW_HIT_FRONT' + suffix, backName = 'ARROW_HIT_BACK' + suffix;
      const body = special ? backgroundBody(stage.bgLayer, frontName) : actor.spine;
      if (body?.skeleton.findSlot(frontName) && body.skeleton.findSlot(backName)) {
        slotFront = slotContainer(body, frontName);
        slotFront.addChild(front);
        slotContainer(body, backName).addChild(back);
        const k = special ? 1.5 : (.9 + Math.random() * .2) / Math.abs(body.scale.x);
        for (const half of [front, back]) {
          half.scale.set(half.scale.x * k, half.scale.y * k);
          half.position.set(44.5 + offset[0], -5 + offset[1]);
          half.angle = offset[2];
        }
      } else {
        const marker = scene?.nodes.ArrowPosition ?? scene?.nodes.CenterPos;
        const node = stage.view.creatures.get(target);
        if (marker) anchor.position.set(marker[4], marker[5]);
        else if (node) {
          const pos = node.VfxSpawnPosition;
          anchor.position.set((pos.X - actor.root.x) / actor.root.scale.x, (pos.Y - actor.root.y) / actor.root.scale.y);
        }
        anchor.angle = -15 + Math.random() * 30;
        anchor.addChild(back, front);
        back.position.set(42.5, 0); front.position.copyFrom(back.position);
        actor.root.reparentChild(back);
        actor.root.setChildIndex(back, 0);
      }
    });
}
