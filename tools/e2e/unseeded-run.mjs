// CHROME=<chromium> URL=<preview> node tools/e2e/unseeded-run.mjs [combat screenshot]
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { finishStartingRoom, toCharSelect } from './start.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const url = new URL(process.env.URL ?? 'http://127.0.0.1:5173/');
url.searchParams.delete('seed');

async function opening(replaySeed, playCombat = false) {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1920, height: 927 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const entry = new URL(url);
    if (replaySeed) entry.searchParams.set('seed', replaySeed);
    await page.goto(entry.href);
    await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 90000 });
    await toCharSelect(page);
    await page.locator('.chs-buttons > :nth-child(6)').click();
    await page.locator('.chs-arrow.right').click();
    await page.locator('.charselect .confirm-btn.shown').click();
    await page.locator('.vp-btn.yes').click();

    await page.waitForFunction(() => window.ui?.room?.kind === 'event' && window.ui.room.ready);
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    const run = await page.evaluate(() => {
      const state = window.G.RunManager.Instance.State;
      return { character: state.Players[0].Character.Id.Entry, level: state.AscensionLevel, seed: state.Rng.StringSeed };
    });
    assert.equal(run.character, 'FOOL');
    assert.equal(run.level, 1);
    assert.match(run.seed, /^[0-9A-HJ-NP-Z]{12}$/);
    await finishStartingRoom(page);
    const nodes = page.locator('.map-screen .mp-normal');
    await nodes.first().waitFor();
    const map = await nodes.evaluateAll(points => points.map(p => p.dataset.coord).sort());

    console.log(`Opening ${run.seed}: ${map.length} map nodes.`);
    if (playCombat) {
      await page.locator('.ftue-confirm').click(); // first map point tutorial
      await page.locator('.mp.travelable').first().click();
      await page.waitForFunction(() => window.ui.room?.kind === 'combat');
      await page.locator('.transition-rect').waitFor({ state: 'hidden' });
      const tutorial = page.locator('.ftue-confirm:visible, .cr-arrow.right:visible').first();
      const endTurn = page.locator('.end-turn-btn.shown:not(.disabled)');
      await tutorial.or(endTurn).first().waitFor();
      while (await tutorial.isVisible()) await tutorial.click();
      await endTurn.waitFor();
      await endTurn.hover();
      if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
    }
    assert.deepEqual(errors, []);
    return { seed: run.seed, map };
  } catch (error) {
    console.error(await page.evaluate(() => ({ room: window.ui?.room?.kind, mapOpen: window.ui?.mapOpen,
      tutorial: document.querySelector('.ftue')?.textContent, screen: document.body.innerText.slice(-500) })), errors);
    throw error;
  } finally {
    await page.close();
  }
}

try {
  const first = await opening(null, true);
  const second = await opening(null);
  assert.notEqual(second.seed, first.seed, 'independent unseeded games received the same seed');
  assert.notDeepEqual(second.map, first.map, 'both openings rendered the same map nodes');
  assert.deepEqual(await opening(first.seed), first, 'replaying the seed changed the opening map');
  console.log(`Unseeded openings ${first.seed} and ${second.seed} gave different maps. Replaying ${first.seed} reproduced its map.`);
} finally {
  await browser.close();
}
