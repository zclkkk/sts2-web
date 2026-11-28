// Pose transitions in a running combat, with Godot rects as the oracle for the rendered controls.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {startRun} from '../e2e/start.mjs';
const reference = JSON.parse(await readFile(process.argv[2], 'utf8'));
const browser = await chromium.launch({executablePath:process.env.CHROME});
const touch = process.env.TOUCH === '1';
const cases = [
  ['thieving_hopper','ThievingHopperWeak',[['GroundedBounds'],['FlyingBounds','Hover']]],
  ['owl_magistrate','OwlMagistrateNormal',[['FlyingBounds','TakeOff'],['IdleBounds','Attack']]],
  ['cubex_construct','CubexConstructNormal',[['BurrowedBounds'],['ChargingBounds','Charge'],['IdleBounds','Hit']]],
  ['test_subject','TestSubjectBoss',[['RespawnBounds1','RespawnTrigger',1],['RespawnBounds2','RespawnTrigger',2]]],
];
try {
  for (const [monster, encounter, sequence] of cases) {
    if (process.argv.length>3 && !process.argv.slice(3).includes(monster)) continue;
    const page = await browser.newPage({viewport: touch ? {width:844,height:390} : {width:1280,height:720},hasTouch:touch,isMobile:touch});
    page.setDefaultTimeout(45000);
    try {
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      const {resolved:poses,intentHeight} = reference['scenes/creature_visuals/'+monster+'.tscn'];
      assert.deepEqual(sequence.map(([group])=>group).sort(),Object.keys(poses).sort());
      await page.goto(process.env.URL+'/?lang=zhs&seed=GEOMETRY&tutorials=off');
      await page.waitForFunction(()=>window.ui?.screen==='menu');
      await startRun(page,{char:1,touch});
      await page.evaluate(encounter=>{
        const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug();
        G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal;
        for (const p of run.Map.StartingMapPoint.Children) p.PointType=G.MapPointType.Monster;
        rooms.normalEncounters[rooms.normalEncountersVisited%rooms.normalEncounters.length]=G.ModelDb.Encounter(G[encounter]);
      },encounter);
      await page.locator('.transition-rect').waitFor({state:'hidden'});
      await page.locator('.map-screen .travelable').first()[touch?'tap':'click']();
      await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
      await page.evaluate(async () => {
        const {N}=await import('/src/game.ts');
        const enemy=G.CombatManager.Instance.DebugOnlyGetState().Enemies[0];
        window.subject=N('Rooms.NCombatRoom').Instance.GetCreatureNode(enemy);
      });
      await page.waitForFunction(()=>subject.onTrigger && subject.overlay?.querySelector('.intents'));
      if (monster==='thieving_hopper') {
        await page.locator('.end-turn-btn.shown:not(.disabled)')[touch?'tap':'click']();
        await page.waitForFunction(async ()=>{
          const {activeStage} = await import('/src/render/stage.ts');
          const actor=activeStage?.actors.get(subject.creature);
          const mount=actor?.root.getChildByLabel('Visuals/CardBoneNode',true);
          const face=mount?.children.find(c=>c.visible && c.getLocalBounds().width > 0 && c.getLocalBounds().height > 0);
          if (!face || !subject.creature.GetPower$_T1(G.SwipePower)?.StolenCard) return false;
          const body=actor.spine, parent=body.parent;
          let layer=face;
          while (layer.parent && layer.parent!==parent) layer=layer.parent;
          const o=body.toLocal({x:0,y:0},face), x=body.toLocal({x:1,y:0},face), y=body.toLocal({x:0,y:1},face);
          return face.visible && (x.x-o.x)*(y.y-o.y)>(x.y-o.y)*(y.x-o.x) &&
            layer.parent===parent && parent.getChildIndex(layer)<parent.getChildIndex(body);
        });
      }
      if (monster==='thieving_hopper') await page.waitForFunction(()=>subject.creature.CombatState.RoundNumber>=2 && document.querySelector('.end-turn-btn.shown:not(.disabled)'));
      // A non-unit visuals scale distinguishes the vertical intent scaling from the X coordinate.
      const scale = monster==='cubex_construct' ? 1 : 1.1;
      const initialWidths = await page.evaluate(()=>[subject.overlay.querySelector('.cr-hitbox').offsetWidth,subject.overlay.querySelector('.hp-bar').offsetWidth]);
      if (scale!==1) await page.evaluate(k=>subject.SetScaleAndHue(k,0),scale);
      let hpMargin;
      for (const [group,trigger,form] of sequence) {
        if (trigger==='Hit') await page.waitForFunction(()=>subject.SpineAnimation.GetCurrentTrack()?.GetAnimationName()==='charge_loop');
        if (trigger==='Attack') await page.waitForFunction(()=>subject.SpineAnimation.GetCurrentTrack()?.GetAnimationName()==='fly_loop');
        if (form===2) await page.waitForFunction(()=>subject.SpineAnimation.GetCurrentTrack()?.GetAnimationName()==='idle_loop2');
        if (trigger==='Hover') {
          await page.locator('.end-turn-btn.shown:not(.disabled)')[touch?'tap':'click']();
          await page.waitForFunction(()=>subject.creature.Monster.IsHovering);
        } else if (trigger) await page.evaluate(({trigger,form})=>{
          const model=subject.creature.Monster;
          if (form) model.Respawns=form;
          if (trigger==='Hit') { model.IsCharging=false; model.IsBurrowed=false; }
          subject.SetAnimationTrigger(trigger);
        },{trigger,form});
        const pose=poses[group];
        // CreatureAnimator can publish the queued state's bounds on the first loop completion.
        // Wait for that event separately from the subsequent DOM paint, including on a software renderer.
        await page.waitForFunction(expected=>{
          const slot=subject.slot;
          return slot && slot.intent.every((v,i)=>Math.abs(v/slot.s-expected[i])<.01);
        },pose.intentPos,{timeout:90000}).catch(e=>{throw Error(monster+'/'+group+' animation: '+e.message);});
        await page.waitForFunction(({bounds,intentPos,intentHeight,scale})=>{
          const el=subject.overlay, hit=el.querySelector('.cr-hitbox'), aim=el.querySelector('.intents');
          const actual=[hit.offsetLeft,hit.offsetTop,hit.offsetWidth,hit.offsetHeight];
          return actual.every((v,i)=>Math.abs(v-bounds[i]*scale)<1) &&
            Math.abs(aim.offsetLeft+aim.offsetWidth/2-intentPos[0])<1 &&
            Math.abs(aim.offsetTop-(intentPos[1]-intentHeight/2)*scale)<1;
        },{...pose,intentHeight,scale},{timeout:5000}).catch(async e=>{
          const state=await page.evaluate(()=>({rect:subject.overlay.querySelector('.cr-hitbox').style.cssText,
            intent:subject.overlay.querySelector('.intents').style.cssText,active:subject.SpineAnimation.GetCurrentTrack()?.GetAnimationName(),pose:subject.pose}));
          throw Error(monster+'/'+group+' '+JSON.stringify(state)+' '+e.message);
        });
        const measurement=await page.evaluate(()=>{
          const el=subject.overlay, hit=el.querySelector('.cr-hitbox'), reticle=el.querySelector('.reticle'), hp=el.querySelector('.hp-bar');
          const slot=subject.slot, aim=subject.VfxSpawnPosition;
          const canvas=document.querySelector('.stage-host canvas');
          // Include normally pointer-transparent paint layers in the browser's actual hit-test order.
          const style=document.createElement('style');
          style.textContent='.creature .intents,.creature .hp-bar,.stage-host canvas {pointer-events:auto!important}';
          document.head.append(style);
          try {
            const above=sel=>{
              const node=el.querySelector(sel), box=node.getBoundingClientRect();
              const stack=document.elementsFromPoint(box.x+box.width/2,box.y+box.height/2);
              return stack.includes(canvas) && stack.indexOf(node)>=0 && stack.indexOf(node)<stack.indexOf(canvas);
            };
            return {hit:[hit.offsetWidth,hit.offsetHeight],reticle:[reticle.offsetWidth,reticle.offsetHeight],margin:hp.offsetWidth-hit.offsetWidth,
              center:[(aim.X-slot.x)/slot.s,(aim.Y-slot.y)/slot.s],above:above('.intents') && above('.cr-state .hp-bar')};
          } finally {style.remove();}
        });
        assert.deepEqual(measurement.reticle,measurement.hit,group+' reticle');
        assert.ok(Math.abs(measurement.margin-(initialWidths[1]-initialWidths[0]))<=1,group+' scaled health bar');
        if (hpMargin!==undefined) assert.ok(Math.abs(measurement.margin-hpMargin)<=1,group+' health bar width');
        hpMargin=measurement.margin;
        assert.ok(measurement.center.every((v,i)=>Math.abs(v-pose.centerPos[i]*scale)<.01),group+' aim');
        assert.ok(measurement.above,group+' intent/state painted above the actor canvas');
        console.log(monster,group);
      }
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
} finally {await browser.close();}
