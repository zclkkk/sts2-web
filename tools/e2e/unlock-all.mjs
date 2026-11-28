// Verify that a fresh profile can select every character and ascension without gaining records.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { toCharSelect, viewport } from './start.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = (process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=eng&tutorials=off';
  const menuReady = () => page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  const progress = () => page.evaluate(() => {
    const p = window.G.SaveManager.Instance.Progress;
    return {
      runs: p.NumberOfRuns,
      wins: Array.from(p.EnemyStats.Values).reduce((sum, stats) => sum + stats.TotalWins, 0),
      revealed: Array.from(p.Epochs).filter((epoch) => epoch.State === window.G.EpochState.Revealed).length,
      discovered: [p.DiscoveredCards, p.DiscoveredRelics, p.DiscoveredPotions].map((ids) => Array.from(ids).length),
    };
  });

  await page.goto(url);
  await menuReady();
  const baseline = await progress();
  assert.equal(baseline.runs, 0);
  assert.equal(baseline.wins, 0);

  await page.click('.mm-compendium');
  const entries = page.locator('.short-submenu-btn');
  await entries.first().waitFor();
  const pictures = await entries.evaluateAll(tiles => Promise.all(tiles.map(async tile => {
    const portrait = tile.querySelector('.ssb-icon');
    await portrait.decode();
    return portrait.currentSrc;
  })));
  assert.equal(new Set(pictures).size, 4, 'each compendium entry shows its own portrait');
  for (const [index, screen, entry] of [
    [0, '.card-library', '.cl-holder .gh-card'],
    [1, '.coll-screen', '.relic-entry-icon'],
    [2, '.coll-screen', '.potion-entry-img'],
  ]) {
    await page.locator('.short-submenu-btn').nth(index).click();
    await page.locator(screen).locator(entry).first().waitFor();
    await page.locator(screen).locator('.back-btn').click();
  }
  await page.locator('.compendium-menu .back-btn').click();

  await toCharSelect(page);
  const expectedCharacters = await page.evaluate(() => Array.from(window.G.ModelDb.AllCharacters).length);
  assert.equal(await page.locator('.chs-btn').count(), expectedCharacters + 1); // includes Random
  assert.equal(await page.locator('.chsb-lock').count(), 0);
  for (let level = 0; level < 10; level++) await page.locator('.chs-arrow.right').click();
  assert.equal(await page.locator('.chs-asc-level').textContent(), '10');
  assert.equal(await page.locator('.chs-arrow.right').count(), 0);
  assert.deepEqual(await progress(), baseline);
  assert.equal(await page.locator('.sp-submenu').count(), 0);

  await page.reload();
  await menuReady();
  assert.equal(await page.locator('.mm-timeline').count(), 0);
  assert.deepEqual(await progress(), baseline);
  assert.deepEqual(errors, []);
  console.log('OK', expectedCharacters, 'characters, ascension 10, unchanged records after reload');
} finally {
  await browser.close();
}
