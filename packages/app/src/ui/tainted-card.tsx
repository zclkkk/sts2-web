import { Application } from 'pixi.js';
import { useEffect, useRef } from 'preact/hooks';
import { buildScene, loadScene } from '../render/scene';
import { animate } from '../render/canvas';

// The 422-square shader quad begins at (-103, -42) and is scaled by 1.2 in the original scene.
const side = Math.ceil(422 * 1.2);
const targets = new Set<CanvasRenderingContext2D>();
let source: Promise<Application | null> | null = null;
let painting = false;

async function load() {
  const scene = await loadScene('scenes/vfx/ui/card/afflictions/tainted/vfx_ui_card_affliction_tainted.tscn');
  if (!scene) return null;
  const app = new Application();
  await app.init({ width: side, height: side, resolution: 1, backgroundAlpha: 0, autoStart: false });
  const root = buildScene(scene);
  root.position.set(103, 42);
  app.stage.addChild(root);
  return app;
}

export function TaintedCard() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = ref.current?.getContext('2d');
    if (!target) return;
    targets.add(target);
    // All copies use the same shader TIME. Draw the scene once, then place it in each affected card's own layer.
    void (source ??= load()).then(app => {
      if (!app || !targets.size || painting) return;
      painting = true;
      animate(() => {
        if (!targets.size) { painting = false; return false; }
        app.render();
        for (const ctx of targets) {
          ctx.clearRect(0, 0, side, side);
          ctx.drawImage(app.canvas, 0, 0);
        }
        return true;
      });
    });
    return () => { targets.delete(target); };
  }, []);
  return <canvas class="card-part tainted-card" ref={ref} width={side} height={side}
    style={{ position: 'absolute', left: -103, top: -42, pointerEvents: 'none' }} />;
}
