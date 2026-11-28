// Normal-speed rest-site evolution, Trial and Pandora's Box, from the single-player map.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';

const touch = process.env.TOUCH === '1';
const out = process.argv[2] ?? '_work/shots/node-fixes/' + (touch ? 'touch' : 'desktop');
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const room of process.argv.slice(3).length ? process.argv.slice(3) : ['evolve', 'trial', 'box']) {
    const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, isMobile: touch, hasTouch: touch });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const press = locator => touch ? locator.tap() : locator.click({ delay: 90 });
    const shot = name => page.screenshot({ path: out + '/' + name + '.png' });
    try {
      await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?seed=CONTINUE1&tutorials=off&lang=zhs');
      await page.waitForFunction(() => window.ui?.screen === 'menu');
      await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal; });
      await startRun(page, { char: 1, touch });
      await page.evaluate(async room => {
        if (room === 'architect') return;
        const run = G.RunManager.Instance.State, me = run.Players[0];
        for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType[{ evolve: 'RestSite', kindle: 'RestSite', trial: 'Unknown', defendant: 'Unknown', punch: 'Unknown', box: 'Treasure' }[room]];
        if (room === 'evolve') {
          await G.RelicCmd.Obtain$3(G.ModelDb.Relic(G.Byrdpip_Relics).ToMutable(), me, -1);
          me.GetRelic(G.Byrdpip_Relics).SwoopsPlayed = 6;
          await G.RelicCmd.Obtain$3(G.ModelDb.Relic(G.MiniatureTent).ToMutable(), me, -1);
        }
        if (room === 'kindle') await G.RelicCmd.Obtain$3(G.ModelDb.Relic(G.PumpkinCandle).ToMutable(), me, -1);
        if (room === 'trial' || room === 'defendant' || room === 'punch') {
          // Punch-Off becomes eligible on the sixth visited floor.
          if (room === 'punch') {
            const visited = run.MapPointHistory[0];
            while (run.TotalFloor < 6) visited.push(visited[0]);
          }
          const queue = run.Act.GetRoomsDebug();
          queue.events.splice(0, queue.events.length, G.ModelDb.Event(room === 'punch' ? G.PunchOff : G.Trial));
          queue.eventsVisited = 0;
          const odds = run.Odds.UnknownMapPoint;
          odds.MonsterOdds = odds.TreasureOdds = odds.ShopOdds = 0;
        }
      }, room);
      if (room === 'architect') {
        // The victory room is entered directly by EnterNextAct and never selected from the pool of map events.
        await page.evaluate(async () => {
          const run = G.RunManager.Instance.State;
          run.Acts.splice(run.CurrentActIndex + 1);
          await G.RunManager.Instance.EnterNextAct();
        });
      } else await press(page.locator('.map-screen .travelable').first());
      await page.locator('.transition-rect').waitFor({ state: 'hidden' });
      if (room === 'evolve') {
        // Miniature Tent allows a second option after resting. Travel is already enabled when Evolve starts.
        await press(page.locator('.rest-btn[aria-disabled=false]:has(img[src*="option_heal"])'));
        await page.locator('.room-layer .proceed-btn.shown').waitFor();
        await press(page.locator('.rest-btn[aria-disabled=false]:has(img[src*="evolve"])'));
        const evolution = page.locator('.byrd-evolution');
        await evolution.waitFor();
        await page.waitForTimeout(1350);
        await shot('evolution');
        if (touch) await press(evolution);
        await evolution.waitFor({ state: 'detached' });
        await page.waitForFunction(() => {
          const ids = G.RunManager.Instance.State.Players[0].Relics.map(r => r.Id.Entry);
          return ids.includes('BYRDINE') && !ids.includes('BYRDPIP');
        });
      } else if (room === 'kindle') {
        const option = page.locator('.rest-btn').filter({hasText:'添火'});
        await option.waitFor();
        const before = await page.evaluate(() => G.RunManager.Instance.State.Players[0].GetRelic(G.PumpkinCandle).DisplayAmount);
        await shot('kindle-before');
        await press(option);
        await shot('kindle-shake');
        await page.locator('.room-layer .proceed-btn.shown').waitFor();
        assert.equal(await page.evaluate(() => G.RunManager.Instance.State.Players[0].GetRelic(G.PumpkinCandle).DisplayAmount),before+5);
        await shot('kindle-settled');
      } else if (room === 'architect') {
        const bubble = page.locator('.speech-bubble').first();
        await bubble.locator(".speech-text").waitFor();
        await page.waitForTimeout(650);
        const first = await bubble.elementHandle();
        await shot('architect-first');
        await press(page.locator('.event-option').first());
        await page.waitForFunction(el => {const a=Number(getComputedStyle(el).opacity); return el.isConnected && a>0 && a<.95;},first);
        await shot('architect-fading');
        await page.waitForFunction(el=>!el.isConnected,first);
        await page.locator('.speech-bubble .speech-text').first().waitFor();
        await page.waitForTimeout(600);
        await shot('architect-next');
      } else if (room === 'defendant') {
        const options = page.locator('.event-option');
        const accept = options.filter({hasText:'接受'});
        await accept.waitFor();
        await page.waitForTimeout(1600);
        await shot('trial-before');
        await press(accept);
        const guilty = options.filter({hasText:'有罪'});
        await guilty.waitFor();
        await page.waitForTimeout(500);
        await shot('trial-defendant');
        await press(guilty);
        await guilty.waitFor({state:'detached'});
        await shot('trial-verdict');
      } else if (room === 'punch') {
        const options = page.locator('.event-option');
        await options.nth(1).waitFor();
        await page.waitForFunction(() => !G.RunManager.Instance.IsChangingRooms);
        await page.waitForTimeout(1600);
        await shot('punch-facing');
        await press(options.nth(1));
        await page.waitForTimeout(1550);
        await shot('punch-stopped');
        await press(options.first());
        await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
        await shot('punch-fight');
      } else if (room === 'trial') {
        const options = page.locator('.event-option');
        const reject = options.filter({ hasText: '拒绝' }), insist = options.filter({ hasText: '坚持到底' });
        await reject.waitFor();
        await page.waitForFunction(() => !G.RunManager.Instance.IsChangingRooms);
        await page.waitForTimeout(1600);
        await press(reject);
        await insist.waitFor();
        await page.waitForTimeout(1500);
        await press(insist);
        await page.locator('.vpopup').waitFor();
        await shot('trial-confirm');
        await press(page.locator('.vpopup .no'));
        await insist.waitFor();
        await press(insist);
        await press(page.locator('.vpopup .yes'));
        await page.waitForFunction(() => !!ui.gameOver || ui.screen === 'gameover');
      } else {
        const box = page.locator('.chest-btn');
        await box.waitFor();
        await page.evaluate(() => { G.RunManager.Instance.TreasureRoomRelicSynchronizer.CurrentRelics[0] = G.ModelDb.Relic(G.PandorasBox); });
        const originalCards = await page.evaluateHandle(() => new Set(G.RunManager.Instance.State.Players[0].Deck.Cards));
        const before = await originalCards.evaluate(cards => [...cards].map(c => c.Id.Entry));
        await press(box);
        await page.waitForFunction(() => ui.room.clickable && !ui.room.selectionOff);
        await press(page.locator('.relic-holder-t'));
        const result = page.locator('.result-cards');
        await result.waitFor();
        const replaced = before.filter(id => /^(STRIKE|DEFEND)_/.test(id)).length;
        assert.equal(await result.locator('.grid-holder').count(), replaced);
        const after = await page.evaluate(() => G.RunManager.Instance.State.Players[0].Deck.Cards.map(c => c.Id.Entry));
        assert.equal(after.length, before.length);
        assert.deepEqual(after.filter(id => /^(STRIKE|DEFEND)_/.test(id)), []);
        const newTitles = await originalCards.evaluate(cards => G.RunManager.Instance.State.Players[0].Deck.Cards
          .filter(card => !cards.has(card)).map(card => card.Title));
        const shownTitles = await result.locator('.gh-card .card-title').allTextContents();
        assert.deepEqual(shownTitles.sort(), newTitles.sort());
        await originalCards.dispose();
        await shot('pandora-results');
        await press(result.locator('.gh-card').first());
        const backdrop = page.locator('.inspect-backstop');
        const corner = { position: { x: 12, y: 12 } };
        if (touch) await backdrop.tap(corner); else await backdrop.click(corner);
        await press(result.locator('.confirm-btn'));
        await result.waitFor({ state: 'detached' });
      }
      if (room === 'evolve' || room === 'box') {
        await press(page.locator(room === 'evolve' ? '.tb-button.tb-map' : '.room-layer .proceed-btn.shown'));
        const next = page.locator('.map-screen .travelable').first();
        await next.waitFor();
        if (room === 'evolve') {
          await page.evaluate(() => {
            const run = G.RunManager.Instance.State;
            for (const point of run.Map.GetPointsInRow(run.CurrentMapCoord.row + 1)) point.PointType = G.MapPointType.Monster;
          });
          await press(next);
          await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
        }
      }
      assert.deepEqual(errors, []);
      console.log('PASS', room);
    } catch (e) {
      await shot(room + '-failed');
      console.error(room, errors);
      throw e;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
