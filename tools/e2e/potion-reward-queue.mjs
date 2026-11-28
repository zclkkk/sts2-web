import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';

const touch = process.env.TOUCH === '1', out = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch });
  const errors = [];
  page.on('pageerror', e => {
    errors.push(e.message);
    console.error(e.message);
  });
  const press = loc => loc[touch ? 'tap' : 'click'](), shot = k => page.screenshot({ path: out + '/potion-' + k + '.png' });
  await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs&seed=CONTINUE1&tutorials=off');
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await startRun(page, { touch, char: 1 });
  await page.evaluate(() => { for (const point of G.RunManager.Instance.State.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster; });
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  await press(page.locator('.map-screen .travelable').first());
  page.setDefaultTimeout(90000);
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  const index = await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), run = G.RunManager.Instance.State, me = state.Players[0];
    for (const c of state.HittableEnemies) c.SetCurrentHpInternal(1);
    window.playedCard = state.CreateCard$Player_T1(G.Whirlwind, me);
    await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
    window.queuedBottle = G.ModelDb.Potion(G.BlockPotion).ToMutable();
    await G.PotionCmd.TryToProcure$3(queuedBottle, me, -1);
    while (me.PotionSlots.includes(null)) await G.PotionCmd.TryToProcure$3(G.ModelDb.Potion(G.BlockPotion).ToMutable(), me, -1);
    run.CurrentRoom.AddExtraReward(me, new G.PotionReward().$ctor_PotionReward$2(G.ModelDb.Potion(G.SneckoOil).ToMutable(), me));
    return me.GetPotionSlotIndex(queuedBottle);
  });
  const slot = page.locator('.tb-potion').nth(index), holder = slot.locator('.tb-potion-holder');
  await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Pause());
  try {
    await playHandCard(page, { cdp: touch && await page.context().newCDPSession(page) });
    await press(slot);
    await press(page.locator('.potion-popup-btn').first());
    await page.waitForFunction(el => getComputedStyle(el).filter !== 'none', await holder.elementHandle());
    await shot('queued');
  } finally { await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Unpause()); }
  const reward = page.locator('.reward-btn').filter({ hasText: '异蛇之油' }).first();
  await reward.waitFor();
  await page.waitForFunction(el => getComputedStyle(el).filter === 'none', await holder.elementHandle());
  assert.equal(await page.evaluate(i => G.RunManager.Instance.State.Players[0].PotionSlots[i] === queuedBottle, index), true);
  await shot('canceled');
  await press(reward);
  await reward.waitFor();
  await shot('full');
  await press(slot);
  await press(page.locator('.potion-popup-btn').last());
  await page.waitForFunction(i => G.RunManager.Instance.State.Players[0].PotionSlots[i] == null, index);
  await press(reward);
  await page.waitForFunction(i => G.RunManager.Instance.State.Players[0].PotionSlots[i]?.Id.Entry === 'SNECKO_OIL', index);
  await shot('acquiring');
  await page.waitForTimeout(800);
  await shot('acquired');
  assert.deepEqual(errors, []);
  console.log('PASS cancellation, full belt, outline and acquisition');
} finally { await browser.close(); }
