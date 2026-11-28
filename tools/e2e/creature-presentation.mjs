// Seed only the encounter, inventory and starting health. Every observed transition starts with player input.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';
const touch = process.env.TOUCH === '1', out = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ['beetle', 'matriarch', 'osty', 'queen', 'nexus', 'hopper', 'millipede']) {
    const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(90000);
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text().slice(0, 300)); });
    const cdp = touch && await page.context().newCDPSession(page), errors = [];
    page.on('pageerror', e => {
      errors.push(e.message);
      console.error(e.message);
    });
    const press = loc => loc[touch ? 'tap' : 'click']();
    const shot = tag => page.screenshot({ path: out + '/' + name + '-' + tag + '.png' });
    await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs&seed=CONTINUE1&tutorials=off');
    await page.waitForFunction(() => window.ui?.screen === 'menu');
    await startRun(page, { touch, char: name === 'beetle' ? 5 : name === 'osty' ? 4 : 1 });
    await page.evaluate(async name => {
      const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug(), me = run.Players[0];
      G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal;
      for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
      rooms.normalEncounters[rooms.normalEncountersVisited % rooms.normalEncounters.length] = G.ModelDb.Encounter(({ beetle: G.ShrinkerBeetleWeak, queen: G.QueenBoss, nexus: G.SoulNexusElite, hopper: G.ThievingHopperWeak, millipede: G.DecimillipedeElite })[name] ?? G.LagavulinMatriarchBoss);
      if (name === 'beetle') for (const type of [G.BloodPotion, G.SneckoOil]) await G.PotionCmd.TryToProcure$3(G.ModelDb.Potion(type).ToMutable(), me, -1);
      if (name === 'beetle') me.Creature.SetCurrentHpInternal(Math.floor(me.Creature.MaxHp * .48));
    }, name);
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    await press(page.locator('.map-screen .travelable').first());
    const end = page.locator('.end-turn-btn.shown:not(.disabled)');
    await end.waitFor();
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    await page.waitForTimeout(800);
    await shot('before');
    const strike = async (kind, target) => {
      await page.evaluate(async kind => {
        const cs = G.CombatManager.Instance.DebugOnlyGetState(), me = cs.Players[0];
        window.playedCard = cs.CreateCard$Player_T1(G[kind], me);
        await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
      }, kind);
      await playHandCard(page, { cdp, attack: kind !== 'BoneShards', target });
    };
    const discard = () => page.waitForFunction(() => [G.PileType.Exhaust, G.PileType.Discard].includes(playedCard.Pile?.Type));
    if (name === 'millipede' || name === 'hopper') {
      const endRound = async (round = 2) => {
        await press(end);
        await page.waitForFunction(round => G.CombatManager.Instance.DebugOnlyGetState()?.RoundNumber >= round, round);
        await end.waitFor();
        if (!touch) await page.mouse.move(4, 4);
      };
      if (name === 'hopper') {
        await endRound();
        await page.waitForFunction(() => !!G.CombatManager.Instance.DebugOnlyGetState().Enemies[0].GetPower$_T1(G.SwipePower)?.StolenCard);
      }
      await shot(name === 'hopper' ? 'holding' : 'idle');
      if (name === 'millipede') {
        await endRound();
        await shot('after-attack');
      } else {
        // Flutter changes both pose and intent while the same card stays in the hopper's grip.
        const icons = page.locator('.creature').last().locator('.intents');
        const onGround = await icons.boundingBox();
        await endRound(3);
        await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState().Enemies[0].Monster.IsHovering);
        const intent = page.locator('.creature').last().locator('.intent-label');
        await intent.filter({hasText: /[0-9]/}).first().waitFor();
        await page.waitForFunction(y => document.querySelector('.creature[data-side="enemy"] .intents').getBoundingClientRect().top < y - 1, onGround.y);
        await shot('airborne');
      }
    } else if (name === 'beetle') {
      const drink = async (id) => {
        const i = await page.evaluate(id => G.RunManager.Instance.State.Players[0].PotionSlots.findIndex(p => p?.Id.Entry === id), id);
        assert.ok(i >= 0);
        await press(page.locator('.tb-potion').nth(i));
        await press(page.locator('.potion-popup-btn').first());
      };
      await drink('BLOOD_POTION');
      await page.waitForFunction(() => {
        const p = G.RunManager.Instance.State.Players[0];
        return p.Creature.CurrentHp > p.Creature.MaxHp * .5;
      });
      await shot('healed');
      await drink('SNECKO_OIL');
      await page.waitForFunction(() => [...document.querySelectorAll('.card-node .card-cost')].some(el => el.textContent === '?'));
      await shot('cost-rolling');
      await page.waitForTimeout(800);
      await page.waitForFunction(() => {
        const hand = G.RunManager.Instance.State.Players[0].PlayerCombatState.Hand.Cards;
        const costs = [...document.querySelectorAll('.card-node .card-cost')].map(e => e.textContent).sort();
        return costs.join() === [...hand].map(c => String(c.EnergyCost.GetWithModifiers(G.CostModifiers.All))).sort().join();
      });
      await shot('cost-settled');
      const orb = page.locator('.orb-node').first();
      const width = await orb.locator('.orb-bounds').evaluate(el => el.getBoundingClientRect().width);
      await press(end);
      await page.waitForFunction(() => G.RunManager.Instance.State.Players[0].Creature.HasPower$_T1(G.ShrinkPower));
      await shot('shrinking');
      await end.waitFor();
      await page.waitForTimeout(900);
      assert.ok(await orb.locator('.orb-bounds').evaluate((el, w) => el.getBoundingClientRect().width < w, width));
      await shot('small');
      const target = await page.evaluateHandle(() => {
        const c = [...G.CombatManager.Instance.DebugOnlyGetState().HittableEnemies][0];
        c.SetCurrentHpInternal(1);
        return c;
      });
      await strike('StrikeDefect', target);
      await page.waitForFunction(() => !G.RunManager.Instance.State.Players[0].Creature.HasPower$_T1(G.ShrinkPower));
      await shot('restoring');
      await page.locator('.rewards-screen').waitFor();
      await shot('room-cleared');
    } else if (name === 'osty') {
      await strike('BoneShards');
      await discard();
      await page.waitForFunction(() => G.RunManager.Instance.State.Players[0].IsOstyMissing);
      const target = await page.evaluateHandle(() => [...G.CombatManager.Instance.DebugOnlyGetState().HittableEnemies][0]);
      const hp = await target.evaluate(c => c.CurrentHp);
      await strike('Unleash', target);
      await shot('miss-shake');
      await discard();
      assert.equal(await target.evaluate(c => c.CurrentHp), hp);
      await shot('miss-settled');
    } else if (name === 'queen' || name === 'nexus') {
      const target = await page.evaluateHandle(name => {
        const creature = G.CombatManager.Instance.DebugOnlyGetState().Enemies.find(c => c.Monster instanceof (name === 'queen' ? G.Queen : G.SoulNexus));
        creature.SetCurrentHpInternal(1);
        return creature;
      }, name);
      await strike('StrikeIronclad', target);
      await page.waitForFunction(c => c.IsDead, target);
      await shot('dying');
      await page.waitForTimeout(1300);
      await shot('settled');
    } else {
      await page.evaluate(() => {
        const c = G.CombatManager.Instance.DebugOnlyGetState().Enemies[0];
        c.GetPower$_T1(G.AsleepPower).SetAmount(1, false);
      });
      await press(end);
      await page.waitForTimeout(650);
      await shot('waking');
      await end.waitFor();
      await page.waitForTimeout(500);
      await shot('awake');
      const target = await page.evaluateHandle(() => {
        const c = [...G.CombatManager.Instance.DebugOnlyGetState().HittableEnemies][0];
        c.SetCurrentHpInternal(1);
        return c;
      });
      await strike('StrikeIronclad', target);
      await page.waitForFunction(c => c.IsDead, target);
      await shot('dying');
      await page.locator('.rewards-screen').waitFor();
      await shot('cleared');
    }
    assert.deepEqual(errors, []);
    console.log('PASS', name);
    await page.close();
  }
} finally { await browser.close(); }
