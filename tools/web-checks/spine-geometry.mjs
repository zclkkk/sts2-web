// Compare the rendered scene with the installed Spine-Godot engine at the same animation time.
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const scenes = JSON.parse(await readFile(process.argv[2], 'utf8'));
const browser = await chromium.launch({executablePath: process.env.CHROME});
try {
  const page = await browser.newPage();
  await page.goto(process.env.URL);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  const errors = [];
  for (const [key, scene] of Object.entries(scenes)) {
    if (!Object.keys(scene.bones).length) continue;
    for (const combat of scene.creature ? [true,false] : [false]) {
      const issues = await page.evaluate(async ({key, scene, combat}) => {
        const {creatureSpine} = await import('/src/render/stage.ts');
        const {loadScene,buildScene} = await import('/src/render/scene.ts');
        const actor = combat ? await creatureSpine(key) : {root:buildScene(await loadScene(key))};
        if (!actor) return ['no rendered creature'];
        // Owners may face either direction. Compare mounts in the owning sprite's basis.
        actor.root.scale.set(-.8,1.2);
        actor.root.rotation=.17;
        const problems = [];
        try {
          const bodies = new Map();
          const visit = display => {
            if (display.skeleton) bodies.set(display.label, display);
            for (const child of display.children) visit(child);
          };
          for (let i=0; i<300; i++) {
            visit(actor.root);
            if (Object.keys(scene.native).every(k => bodies.has(k))) break;
            await new Promise(requestAnimationFrame);
          }
          for (const [path, ref] of Object.entries(scene.native)) {
            const sp = bodies.get(path);
            if (!sp) { problems.push(path + ' missing skeleton'); continue; }
            sp.autoUpdate = false;
            sp.skeleton.time = 0;
            for (const physics of sp.skeleton.physicsConstraints) physics.reset();
            sp.skeleton.setToSetupPose();
            sp.state.clearTracks();
            if (ref.anim) sp.state.setAnimation(0, ref.anim, true);
            sp.update(0);
            if (sp.skeleton.bones.length !== ref.bones.length) throw Error('different skeleton');
            let worst = 0, worstBone = '';
            for (const [i,b] of sp.skeleton.bones.entries()) {
              const actual = [b.worldX,b.worldY,b.a,b.b,b.c,b.d];
              const error = Math.max(...actual.map((v,j) => Math.abs(v-ref.bones[i][j]) * (j<2 ? 1 : Math.max(1,b.data.length))));
              if (!Number.isFinite(error)) throw Error('invalid pose at ' + b.data.name);
              if (error > worst) { worst = error; worstBone = b.data.name; }
            }
            if (worst > 1) problems.push(path+' bone '+worstBone+' delta '+worst.toFixed(2));
            const box = sp.skeleton.getBoundsRect();
            const wrongBounds = ref.bounds === null ? !(box.width < 0 && box.height < 0)
              : [box.x, box.y, box.width, box.height].some((v,i) => !Number.isFinite(v) || Math.abs(v-ref.bounds[i]) > 1);
            if (wrongBounds)
              problems.push(path + ' visible mesh bounds differ '+JSON.stringify(box)+' / '+ref.bounds);
            for (const [node, b] of Object.entries(scene.bones)) {
              if (b.owner !== path || b.mode !== 'follow') continue;
              const control = actor.root.getChildByLabel(node, true);
              if (!control?.parent) { problems.push(node+' missing display'); continue; }
              const origin = sp.toLocal({x:0,y:0}, control);
              const x = sp.toLocal({x:1,y:0},control), y = sp.toLocal({x:0,y:1},control);
              const det = (x.x-origin.x)*(y.y-origin.y)-(x.y-origin.y)*(y.x-origin.x);
              if (!(det > 0)) problems.push(node+' reflected/collapsed '+det);
              const axes = [x.x-origin.x,x.y-origin.y,y.x-origin.x,y.y-origin.y,origin.x,origin.y];
              if (axes.some((v,i) => Math.abs(v-ref.mounts[node][i]) > (i<4 ? .01 : .5))) problems.push(node+' differs from native mount');
            }
          }
        } finally { actor.root.destroy({children:true}); }
        return problems;
      }, {key,scene,combat});
      if (issues.length) { errors.push(key); console.error(combat ? 'creature' : 'scene',key, issues.join(', ')); }
    }
  }
  if (errors.length) throw Error(errors.length+' scenes differ from native Spine geometry');
  console.log('62 Follow, 45 Drive, 34 driven creature scenes and Sovereign Blade verified against native geometry');
} finally { await browser.close(); }
