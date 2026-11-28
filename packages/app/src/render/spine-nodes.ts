// Godot SpineBoneNode and SpineSlotNode in the coordinate system of their nearest SpineSprite.
import { Container, Matrix } from 'pixi.js';
import { Physics, Vector2, type Spine } from '@esotericsoftware/spine-pixi-v8';

export interface SpineNode {
  owner: string;
  m: [number, number, number, number, number, number];
  behind?: boolean;
  segment?: 'left' | 'right';
  bone?: string;
  slot?: string;
  mode?: 'drive' | 'follow';
}
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) || '.';

export class SpineNodes {
  readonly controls = new Map<string, Container>();
  private definitions: Record<string, SpineNode>;
  constructor(definitions: Record<string, SpineNode> = {}) {
    this.definitions = definitions;
    for (const [path, data] of Object.entries(definitions)) {
      const control = new Container({label: path});
      control.setFromMatrix(new Matrix(...data.m));
      this.controls.set(path, control);
    }
  }
  // An exported item's matrix is relative to its closest bone/slot attachment.
  attachment(path: string) {
    for (let p = parentOf(path); p !== '.'; p = parentOf(p)) {
      if (this.definitions[p]?.mode || this.definitions[p]?.slot !== undefined) return this.controls.get(p);
    }
  }
  bind(owner: string, sp: Spine) {
    sp.label = owner;
    const entries = Object.entries(this.definitions).filter(([, n]) => n.owner === owner);
    if (!entries.length || !sp.parent) return;
    const back = new Container(), front = new Container(), frame = new Matrix(), point = new Vector2();
    sp.parent.addChildAt(back, sp.parent.getChildIndex(sp));
    sp.parent.addChildAt(front, sp.parent.getChildIndex(sp) + 1);
    const poses = new Map<string, Matrix>();
    const behindCounts = new Map<Container, number>();
    const nodes = entries.map(([path, data]) => {
      const parent = parentOf(path), parentPose = poses.get(parent);
      const control = this.controls.get(path)!;
      const bone = data.bone ? sp.skeleton.findBone(data.bone) : null;
      const slot = data.slot ? sp.skeleton.findSlot(data.slot) : null;
      const pose = new Matrix();
      poses.set(path, pose);
      if (slot) sp.addSlotObject(slot, control);
      else if (parent === owner) (data.behind ? back : front).addChild(control);
      else {
        const holder = this.controls.get(parent)!;
        if (data.behind) {
          const index = behindCounts.get(holder) ?? 0;
          holder.addChildAt(control, index);
          behindCounts.set(holder, index + 1);
        } else holder.addChild(control);
      }
      return {data, control, pose, parentPose, bone, slot};
    });
    const previous = sp.afterUpdateWorldTransforms;
    const update = () => {
      sp.updateLocalTransform();
      for (const layer of [back, front]) {
        layer.setFromMatrix(sp.localTransform);
        layer.visible = sp.visible;
        layer.alpha = sp.alpha;
      }
      // Godot signals world_transforms_changed once. Follow samples that animated
      // pose; Drive edits local bones before the second constraint solve.
      for (const {control, pose, data, parentPose, bone, slot} of nodes) {
        if (slot) {
          const b = slot.bone;
          pose.set(b.a, b.c, -b.b, -b.d, b.worldX, b.worldY);
        } else if (bone && data.mode === 'follow') {
          // Spine-Godot reconstructs rotation and positive world scales in Y-down space.
          pose.identity().rotate(bone.getWorldRotationX() * Math.PI / 180).scale(bone.getWorldScaleX(), bone.getWorldScaleY());
          pose.tx = bone.worldX; pose.ty = bone.worldY;
          control.setFromMatrix(parentPose ? frame.copyFrom(parentPose).invert().append(pose) : pose);
        } else {
          control.updateLocalTransform();
          pose.copyFrom(control.localTransform);
          if (parentPose) pose.prepend(parentPose);
          if (!bone || data.mode !== 'drive') continue;
          point.set(pose.tx, pose.ty);
          if (bone.parent) {
            const p = bone.parent;
            if (p.a*p.d === p.b*p.c) continue; // a collapsed animated parent has no inverse
            p.worldToLocal(point);
          }
          bone.x = point.x; bone.y = point.y;
          bone.rotation = bone.worldToLocalRotation(Math.atan2(pose.b, pose.a) * 180 / Math.PI) - 180;
          bone.scaleX = Math.hypot(pose.a, pose.b);
          bone.scaleY = Math.sign(pose.a * pose.d - pose.b * pose.c) * Math.hypot(pose.c, pose.d);
        }
      }
      if (hasDrives) sp.skeleton.updateWorldTransform(Physics.pose);
    };
    const hasDrives = nodes.some(n => n.data.mode === 'drive' && n.bone);
    sp.afterUpdateWorldTransforms = sprite => { previous(sprite); update(); };
    sp.update(0);
  }
}
