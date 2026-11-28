// Restore the completed training fight through Continue and leave its parent event.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRun, travel } from './start.mjs';

const touch = process.env.TOUCH === '1';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ hasTouch: touch, isMobile: touch, viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
  const press = target => touch ? target.tap() : target.click();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(new URL('?seed=LANTERN_REGRESSION&tutorials=off', process.env.URL).href);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
  await startRun(page, { char: 1, touch });
  await page.evaluate(() => {
    const rs = G.RunManager.Instance.State;
    for (const p of rs.Map.StartingMapPoint.Children) p.PointType = G.MapPointType.Unknown;
    const rooms = rs.Act.GetRoomsDebug();
    rooms.events.splice(0, rooms.events.length, G.ModelDb.Event(G.BattlewornDummy));
    rooms.eventsVisited = 0;
    const odds = rs.Odds.UnknownMapPoint;
    odds.MonsterOdds = odds.TreasureOdds = odds.ShopOdds = 0;
  });
  await travel(page, touch);
  await press(page.locator('.event-option').first());
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  // Prepare the snapshot written by CombatManager when the training fight is won.
  await page.evaluate(async () => {
    const room = G.RunManager.Instance.State.CurrentRoom;
    room.MarkPreFinished();
    await G.SaveManager.Instance.SaveRun(room, false);
  });
  await page.reload();
  await press(page.locator('.mm-continue'));
  await page.locator('.rewards-screen').waitFor();
  await press(page.locator('.rewards-screen .proceed-btn.shown'));
  const proceed = page.locator('.event-option').first();
  await proceed.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  await press(proceed);
  await page.locator('.map-screen .travelable').first().waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: continued the finished fight, returned to the event, skipped its reward and reached the map.');
} finally { await browser.close(); }
