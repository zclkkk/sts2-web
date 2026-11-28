// Inspect the visible top bar at Neow, then after a changed boss and a temporary room override.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';

const touch = process.env.TOUCH === '1';
const out = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch });
  await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs&tutorials=off&seed=CONTINUE1');
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await page.evaluate(() => {
    window.hpLabels = [];
    const sample = () => {
      const text = document.querySelector('.tb-label.hp')?.textContent;
      if (text && hpLabels.at(-1) !== text) hpLabels.push(text);
      if (!ui.mapOpen) requestAnimationFrame(sample);
    };
    sample();
  });
  await startRun(page, { touch, char: 1 });
  const labels = await page.evaluate(() => hpLabels);
  assert.ok(labels.some(text => {
    const [hp, max] = text.split('/').map(Number);
    return hp > 0 && hp < max;
  }), JSON.stringify(labels));
  assert.ok(labels.some(text => {
    const [hp, max] = text.split('/').map(Number);
    return hp === max;
  }));
  const hintName = await page.evaluate(() => {
    const run = G.RunManager.Instance.State;
    const boss = G.ModelDb.Encounter(run.Act.BossEncounter instanceof G.KaiserCrabBoss ? G.QueenBoss : G.KaiserCrabBoss);
    G.MapCmd.SetBossEncounter(run, boss);
    return boss.Title.GetFormattedText();
  });
  const bossIcon = page.locator('.tb-room[src*="kaiser_crab"],.tb-room[src*="queen"]').last();
  await bossIcon.waitFor();
  await bossIcon[touch ? 'tap' : 'hover']();
  const tooltip = page.locator('.hover-tips');
  await tooltip.getByText(hintName, { exact: false }).first().waitFor();
  await page.screenshot({ path: out + '/topbar-boss.png' });
  const secondName = await page.evaluate(() => {
    const run = G.RunManager.Instance.State;
    const next = G.ModelDb.Encounter(run.Act.BossEncounter instanceof G.KaiserCrabBoss ? G.QueenBoss : G.KaiserCrabBoss);
    run.Act.SetSecondBossEncounter(next);
    G.MapCmd.SetBossEncounter(run, run.Act.BossEncounter);
    return next.Title.GetFormattedText();
  });
  const bosses = page.locator('.tb-hit').filter({ has: page.locator('.tb-room[src*="kaiser_crab"]') })
    .filter({ has: page.locator('.tb-room[src*="queen"]') });
  await bosses.waitFor();
  if (!touch) await page.mouse.move(0, 0);
  await bosses[touch ? 'tap' : 'hover']();
  await tooltip.getByText(secondName, { exact: false }).first().waitFor();
  await page.screenshot({ path: out + '/topbar-double-boss.png' });
  await page.evaluate(() => {
    for (const point of G.RunManager.Instance.State.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Shop;
  });
  await page.locator('.map-screen .travelable').first()[touch ? 'tap' : 'click']();
  const shop = page.locator('.top-bar .tb-room:not(.outline)[src*="/shop"]');
  await shop.waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  await page.screenshot({ path: out + '/topbar-shop.png' });
  // EnterRoomDebug sets Unknown, then EnterRoom calls ExitCurrentRooms and clears it before RoomEntered.
  // A sticky override would request unknown_rest_site in place of the regular rest icon.
  await page.evaluate(async () => { await G.RunManager.Instance.EnterRoomDebug(G.RoomType.RestSite, G.MapPointType.Unknown, null, false); });
  await shop.waitFor({ state: 'detached' });
  await page.locator('.top-bar .tb-room:not(.outline)[src*="/rest_site"]').waitFor();
  await page.screenshot({ path: out + '/topbar-rest.png' });
  console.log('PASS Neow HP, boss change, room icon and cleanup');
} finally { await browser.close(); }
