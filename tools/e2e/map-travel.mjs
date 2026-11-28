// Play through a short first fight, then choose a room from the ordinary map.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';

const touch = process.env.TOUCH === '1';
const activate = touch ? 'tap' : 'click';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const flight of [false, true]) {
    const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1440, height: 810 }, hasTouch: touch, isMobile: touch });
    await page.goto(new URL('?seed=CONTINUE1&tutorials=off', process.env.URL ?? 'http://127.0.0.1:47174').href);
    await page.waitForFunction(() => window.ui?.screen === 'menu');
    await startRun(page, { char: 1, touch });
    await page.locator('.map-screen .mp-normal.travelable').first()[activate]();
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    const options = await page.evaluate(async flight => {
      const run = G.RunManager.Instance.State, state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
      if (flight) run.AddModifierDebug(G.ModelDb.Modifier(G.Flight).ToMutable());
      for (const enemy of state.HittableEnemies) enemy.SetCurrentHpInternal(1);
      const card = state.CreateCard$Player_T1(G.Whirlwind, me);
      await G.CardPileCmd.AddGeneratedCardToCombat(card, G.PileType.Hand, me);
      window.playedCard = card;
      const point = run.CurrentMapPoint;
      const coords = points => [...points].map(p => p.coord.col + ',' + p.coord.row).sort();
      return { connected: coords(point.Children), nextRow: coords(run.Map.GetPointsInRow(point.coord.row + 1)) };
    }, flight);
    assert.ok(options.nextRow.length > options.connected.length);
    await playHandCard(page, { cdp: touch && await page.context().newCDPSession(page) });
    await page.locator('.proceed-btn.shown')[activate]();
    const points = page.locator('.map-screen .mp-normal.travelable');
    await points.first().waitFor();
    const reachable = await points.evaluateAll(nodes => nodes.map(n => n.dataset.coord).sort());
    assert.deepEqual(reachable, flight ? options.nextRow : options.connected);
    const destination = flight ? reachable.find(p => !options.connected.includes(p)) : reachable[0];
    await page.locator('.mp-normal[data-coord="' + destination + '"]')[activate]();
    await page.waitForFunction(expected => {
      const coord = G.RunManager.Instance.State.CurrentMapCoord;
      return !ui.mapOpen && coord.col + ',' + coord.row === expected;
    }, destination);
    console.log(flight ? 'Flight reached an unconnected room.' : 'Normal travel reached a connected room.', destination);
    await page.close();
  }
} finally { await browser.close(); }
