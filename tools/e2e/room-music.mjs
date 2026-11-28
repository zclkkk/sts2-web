import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { openAudioProfile, recordOutput } from './game-audio.mjs';
const touch = process.env.TOUCH === '1', dir = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, isMobile: touch, hasTouch: touch });
  const press = loc => loc[touch ? 'tap' : 'click'](), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(90000);

  await openAudioProfile(page, 'music');
  await startRun(page, { touch, char: 1 });
  await recordOutput(page, dir + '/music-act.webm');
  await page.evaluate(() => {
    const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug(), odds = run.Odds.UnknownMapPoint;
    for (const p of run.Map.StartingMapPoint.Children) p.PointType = G.MapPointType.Unknown;
    rooms.events.splice(0, rooms.events.length, G.ModelDb.Event(G.WelcomeToWongos));
    rooms.eventsVisited = 0;
    odds.MonsterOdds = odds.ShopOdds = odds.TreasureOdds = 0;
  });
  await press(page.locator('.map-screen .travelable').first());
  const options = page.locator('.event-option');
  await options.nth(3).waitFor();
  await page.waitForTimeout(1400);
  await recordOutput(page, dir + '/music-wongos.webm');
  await page.screenshot({ path: dir + '/music-wongos.png' });
  await press(options.last());
  await options.nth(3).waitFor({ state: 'detached' });
  await page.waitForTimeout(1700);
  await recordOutput(page, dir + '/music-resumed.webm');
  await page.screenshot({ path: dir + '/music-resumed.png' });
  assert.deepEqual(errors, []);
  console.log('PASS chapter, custom event, restored chapter output');
} finally { await browser.close(); }
