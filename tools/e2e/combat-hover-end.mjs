// A player can leave a top-bar tooltip visible while the enemy's end-of-turn Doom kills it.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(new URL('?seed=CONTINUE1&tutorials=off', process.env.URL).href);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal; });
  await startRun(page, { char: 1 });
  await page.evaluate(() => {
    for (const point of G.RunManager.Instance.State.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
  });
  await page.locator('.map-screen .travelable').first().click();
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await page.evaluate(async () => {
    const cs = G.CombatManager.Instance.DebugOnlyGetState();
    for (const enemy of cs.Enemies) {
      await G.PowerCmd.Apply$PlayerChoiceContext_Creature_Decimal_Creature_CardModel_Boolean_T1(
        G.DoomPower, G.ThrowingPlayerChoiceContext.$new(), enemy, enemy.CurrentHp, cs.Players[0].Creature, null);
    }
  });
  await page.locator('.end-turn-btn.shown').click();
  await page.locator('.tb-hit:has(.tb-label.gold)').hover();
  const tip = page.locator('.hover-tip-title').first();
  await tip.waitFor();
  const old = await tip.textContent();
  await page.locator('.rewards-screen').waitFor();
  assert.ok(old?.trim());
  assert.equal(await page.locator('.hover-tip-title').allTextContents().then(t => t.includes(old)), false);
  console.log('PASS: hovered the top bar during the winning turn and the reward screen cleared the old tooltip.');
} finally { await browser.close(); }
