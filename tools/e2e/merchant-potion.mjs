// Throw a Foul Potion through the ordinary potion belt. [TOUCH=1] node tools/e2e/merchant-potion.mjs [standard|blitz|fake]
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { advanceBlitzFight } from './pile-input.mjs';

const touch = process.env.TOUCH === '1';
const activate = touch ? 'tap' : 'click';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
async function check(room) {
  const page = await browser.newPage({ hasTouch: touch, isMobile: touch,
    viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e); });
  page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.error(m.text()); } });
  await page.goto(new URL('?seed=MERCHANT&tutorials=off', process.env.URL ?? 'http://127.0.0.1:47174').href);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
  await startRun(page, { char: 1, mode: room === 'blitz' ? 'blitz' : 'standard', touch });
  if (room === 'blitz') {
    await advanceBlitzFight(page, touch);
    await page.waitForFunction(() => G.RunManager.Instance.State.ActFloor === 3);
    await advanceBlitzFight(page, touch);
    await page.locator('.shop[data-kind=blitz-shop]').waitFor();
  } else if (room === 'fake') {
    // Place the real act-two event directly. The rest of the test uses the potion belt and the merchant.
    await page.evaluate(() => G.RunManager.Instance.EnterRoomDebug(G.RoomType.Event, G.MapPointType.Unknown, G.ModelDb.Event(G.FakeMerchant), true));
  } else {
    await page.evaluate(() => {
      const run = G.RunManager.Instance.State;
      for (const p of run.Map.GetPointsInRow(run.CurrentMapCoord.row + 1)) p.PointType = G.MapPointType.Shop;
    });
    await page.locator('.map-screen .mp-normal.travelable').first()[activate]();
  }
  const merchant = page.locator('.merchant-btn');
  await merchant.waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  const slotIndex = await page.evaluate(async () => {
    const me = G.RunManager.Instance.State.Players[0];
    const potion = G.ModelDb.Potion(G.FoulPotion).ToMutable();
    await G.PotionCmd.TryToProcure$3(potion, me, -1);
    return me.GetPotionSlotIndex(potion);
  });
  assert.ok(slotIndex >= 0, 'the fixture puts the potion in the belt');
  const slot = page.locator('.tb-potion').nth(slotIndex);
  const balance = await page.evaluate(() => G.RunManager.Instance.State.Players[0].Gold);
  const foulLines = room === 'fake' && await page.evaluate(() => {
    G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal;
    return Array.from(G.FakeMerchant.Dialogue.FoulPotionLines).map(l => l.GetFormattedText());
  });
  await slot[activate]();
  await page.locator('.potion-popup-btn').first()[activate]();
  await page.locator('.targeting-arrow').waitFor({ state: 'visible' });
  await merchant[activate]();
  if (room === 'fake') {
    await page.waitForFunction(lines => [...document.querySelectorAll('.speech-text')].some(el => lines.includes(el.textContent.trim())), foulLines);
    await merchant[activate]();
    assert.equal(await page.locator('.shop-inv.open').count(), 0, 'the merchant stays locked during the potion dialogue');
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    await page.locator('.combat-ui .card-node .card').first().waitFor();
  } else await page.locator('.shop-scene-fx .speech-text').filter({ hasText: /\S/ }).waitFor();
  const expected = room === 'fake' ? balance : balance + 100;
  await page.waitForFunction(({ index, expected, blitz }) => {
    const me = G.RunManager.Instance.State.Players[0];
    const gold = document.querySelector('.tb-label.gold');
    return me.PotionSlots[index] == null && document.querySelectorAll('.tb-potion')[index]?.classList.contains('empty')
      && me.Gold === expected && (blitz ? !gold : gold && Number(gold.textContent) === expected);
  }, { index: slotIndex, expected, blitz: room === 'blitz' }, { timeout: 12000 });
  if (room !== 'fake') {
    assert.equal(await page.locator('.shop-inv.open').count(), 0, 'throwing leaves the rug closed');
    await merchant[activate]();
    await page.locator('.shop-inv.open').waitFor();
  }
  assert.deepEqual(errors, []);
  console.log(`${touch ? 'Touch' : 'Mouse'} ${room}: ${balance} → ${expected} gold; potion consumed; ${room === 'fake' ? 'fight started' : 'shop still opens'}.`);
  await page.close();
}
try {
  for (const room of process.argv.length > 2 ? process.argv.slice(2) : ['standard', 'blitz', 'fake']) {
    assert.ok(['standard', 'blitz', 'fake'].includes(room));
    await check(room);
  }
} finally {
  await browser.close();
}
