import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { openAudioProfile, recordOutput } from './game-audio.mjs';

const touch = process.env.TOUCH === '1', dir = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch });
  page.setDefaultTimeout(90000);
  const press = loc => loc[touch ? 'tap' : 'click'](), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await openAudioProfile(page, 'sfx');
  await startRun(page, { touch, char: 1 });
  await page.evaluate(() => {
    const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug();
    for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
    rooms.normalEncounters[rooms.normalEncountersVisited % rooms.normalEncounters.length] = G.ModelDb.Encounter(G.SlumberingBeetleNormal);
  });
  await press(page.locator('.map-screen .travelable').first());
  const end = page.locator('.end-turn-btn.shown:not(.disabled)');
  await end.waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const cs = G.CombatManager.Instance.DebugOnlyGetState();
    const first = cs.Enemies.find(c => c.Monster instanceof G.SlumberingBeetle);
    const second = await G.CreatureCmd.Add$3(G.SlumberingBeetle, cs);
    // Wake the newer sound first. The older sleeper stays on the battlefield until the following turn.
    first.GetPower$_T1(G.SlumberPower).SetAmount(2, false);
    second.GetPower$_T1(G.SlumberPower).SetAmount(1, false);
  });
  for (let awake = 0; awake <= 2; awake++) {
    if (awake) await press(end);
    await page.waitForFunction(awake => G.CombatManager.Instance.DebugOnlyGetState().Enemies.filter(c => c.Monster.IsAwake).length === awake, awake);
    await end.waitFor();
    await page.waitForTimeout(1500);
    const peak = await recordOutput(page, dir + '/beetles-awake-' + awake + '.webm', 2000, awake < 2);
    if (awake === 2) assert.ok(peak < .001, 'sleep loop still audible after both wake: ' + peak);
    await page.screenshot({ path: dir + '/beetles-awake-' + awake + '.png' });
  }
  assert.deepEqual(errors, []);
  console.log('PASS two sleeping loops, one sleeping loop, silence');
} finally { await browser.close(); }
