// Save and reload a Dread win through the original victory bookkeeping, then read the record on the selector.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {toCharSelect} from './start.mjs';
const out=process.env.SHOTS ?? '_work/shots/node-fixes/desktop';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME});
try {
  for(const tag of ['win','', '0.113.0']) {
    const page=await browser.newPage({viewport:{width:1280,height:720}});
    await page.goto(process.env.URL+'?seed=CONTINUE1&tutorials=off&lang=zhs');
    await page.waitForFunction(()=>window.ui?.screen==='menu');
    await page.evaluate(async tag=>{
      const sm=G.SaveManager.Instance, stats=sm.Progress.GetOrCreateCharacterStats(G.ModelDb.Character(G.Ironclad).Id);
      sm._progressSaveManager.UpdateDreadWinStreakOnVictory(stats,true);
      if(tag!=='win') stats.BestSingleplayerDreadWinStreakThisVersionTag=tag;
      sm.SaveProgressFile();
      await G.$.vfs.flush();
    },tag);
    await page.reload();
    await page.waitForFunction(()=>window.ui?.screen==='menu');
    await toCharSelect(page,'dread');
    await page.locator('.chs-buttons > :first-child').click();
    const records=page.locator('.dread-records');
    await records.locator('b').waitFor();
    assert.equal(await records.locator('b').innerText(),'1');
    const label=await records.locator('span').innerText();
    if(tag==='0.113.0') assert.match(label,/0\.113\.0/);
    else assert.equal(label,'最佳连胜');
    await page.screenshot({path:out+'/dread-'+(tag||'empty-tag')+'.png'});
    console.log('PASS',tag||'empty tag',label);
    await page.close();
  }
} finally {await browser.close();}
