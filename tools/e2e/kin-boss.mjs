// Fight The Kin from the ordinary map. Aim at each follower's visible center and verify who took damage.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';

const touch = process.env.TOUCH === '1';
const out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const mode of ['standard', 'dread']) {
    const page = await browser.newPage({ hasTouch: touch, isMobile: touch,
      viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('?seed=CONTINUE1&tutorials=off', process.env.URL ?? 'http://127.0.0.1:47174').href);
    await page.waitForFunction(() => window.ui?.screen === 'menu');
    await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
    await startRun(page, { char: 1, mode, touch });
    await page.evaluate(() => {
      const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug();
      for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
      rooms.normalEncounters[rooms.normalEncountersVisited % rooms.normalEncounters.length] = G.ModelDb.Encounter(G.TheKinBoss);
    });
    await page.locator('.map-screen .mp-normal.travelable').first()[touch ? 'tap' : 'click']();
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    if (out) await page.screenshot({ path: out + '/' + mode + '.png' });
    const cdp = touch ? await page.context().newCDPSession(page) : undefined;
    const followers = mode === 'dread' ? 3 : 2;
    const hp = () => [...G.CombatManager.Instance.DebugOnlyGetState().Enemies].map(enemy => enemy.CurrentHp);
    assert.equal((await page.evaluate(hp)).length, followers + 1);
    for (let i = 0; i < followers; i++) {
      const target = await page.evaluateHandle(async index => {
        const combat = G.CombatManager.Instance.DebugOnlyGetState(), player = combat.Players[0];
        window.playedCard = combat.CreateCard$Player_T1(G.Shiv, player);
        await G.CardPileCmd.AddGeneratedCardToCombat(window.playedCard, G.PileType.Hand, player);
        return [...combat.Enemies][index];
      }, i);
      const before = await page.evaluate(hp);
      await playHandCard(page, { attack: true, cdp, target });
      await page.waitForFunction(() => window.playedCard.Pile?.Type === G.PileType.Exhaust);
      const after = await page.evaluate(hp);
      assert.deepEqual(after.map((value, j) => value !== before[j]), before.map((_, j) => j === i));
      assert.ok(after[i] < before[i]);
      await target.dispose();
    }
    assert.deepEqual(errors, []);
    console.log(mode, 'hit each of', followers, 'followers individually.');
    await page.close();
  }
} finally { await browser.close(); }
