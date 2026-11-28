// Normal-speed animation acceptance. Fixtures provide the next encounter, card or intent.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';

// Sample an empty area of the painted battlefield to see the full-screen effect arrive and clear.
async function backgroundLight(page) {
  const { width, height } = page.viewportSize();
  const crop = { x: Math.round(width * .06), y: Math.round(height * .19), width: Math.round(width * .22), height: Math.round(height * .18) };
  const image = await page.screenshot({ type: 'jpeg', clip: crop });
  return page.evaluate(async data => {
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + data;
    await img.decode();
    const ctx = new OffscreenCanvas(32, 24).getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 24);
    const pixels = ctx.getImageData(0, 0, 32, 24).data;
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) total += pixels[i] + pixels[i + 1] + pixels[i + 2];
    return total / (32 * 24 * 3);
  }, image.toString('base64'));
}
async function waitForLight(page, matches, label) {
  const deadline = Date.now() + 14000;
  while (Date.now() < deadline) {
    if (matches(await backgroundLight(page))) return;
    await page.waitForTimeout(70);
  }
  throw Error(label);
}

const touch = process.env.TOUCH === '1';
const dir = process.env.SHOTS ?? '_work/shots/node-fixes/' + (touch ? 'touch' : 'desktop');
await mkdir(dir, { recursive: true });
const cases = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const allCases = ['ByrdSwoop', 'segments', 'reattach', 'kin', 'burn', 'doom', 'ReaperForm', 'SerpentForm', 'EchoForm', 'DemonForm', 'VoidForm'];
  for (const name of cases.length ? cases : allCases) {
    const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, isMobile: touch, hasTouch: touch });
    page.setDefaultTimeout(90000);
    const cdp = touch && await page.context().newCDPSession(page);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const press = loc => touch ? loc.tap() : loc.click();
    const shot = tag => page.screenshot({ path: dir + '/' + name + '-' + tag + '.png' });
    try {
      await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?seed=CONTINUE1&tutorials=off&lang=zhs');
      await page.waitForFunction(() => window.ui?.screen === 'menu');
      await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal; });
      await startRun(page, { touch, char: ({ SerpentForm: 2, ReaperForm: 4, EchoForm: 5, VoidForm: 3 })[name] ?? 1 });
      await page.evaluate(async name => {
        const run = G.RunManager.Instance.State, me = run.Players[0], queue = run.Act.GetRoomsDebug();
        for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
        const encounter = ({ segments: 'DecimillipedeElite', reattach: 'DecimillipedeElite', phobia: 'DecimillipedeElite', kin: 'TheKinBoss', burn: 'TestSubjectBoss' })[name];
        if (name === 'phobia') G.SaveManager.Instance.PrefsSave.PhobiaMode = true;
        if (encounter) queue.normalEncounters[queue.normalEncountersVisited % queue.normalEncounters.length] = G.ModelDb.Encounter(G[encounter]);
        if (name === 'ByrdSwoop') {
          await G.RelicCmd.Obtain$3(G.ModelDb.Relic(G.Byrdpip_Relics).ToMutable(), me, -1);
          me.GetRelic(G.Byrdpip_Relics).SwoopsPlayed = 5;
        }
      }, name);
      await press(page.locator('.map-screen .travelable').first());
      await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
      await page.locator('.transition-rect').waitFor({ state: 'hidden' });
      if (name === 'burn' || name === 'doom') {
        const target = await page.evaluateHandle(async name => {
          const cs = G.CombatManager.Instance.DebugOnlyGetState(), enemy = cs.Enemies[0];
          if (name === 'burn') {
            const monster = enemy.Monster;
            monster.SetMoveImmediate(monster.MoveStateMachine.States.get_Item('BURNING_GROWL_MOVE'), true);
          } else {
            await G.PowerCmd.Apply$PlayerChoiceContext_Creature_Decimal_Creature_CardModel_Boolean_T1(
              G.DoomPower, G.ThrowingPlayerChoiceContext.$new(), enemy, enemy.CurrentHp, cs.Players[0].Creature, null);
          }
          return enemy;
        }, name);
        const baseline = await backgroundLight(page);
        await press(page.locator('.end-turn-btn.shown'));
        await waitForLight(page, light => light < baseline * .8, name + ' should darken the battlefield');
        await shot('overlay');
        await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState()?.RoundNumber >= 2);
        await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
        await waitForLight(page, light => light > baseline * .9, name + ' should clear the overlay');
        if (name === 'burn') {
          const burns = await page.evaluate(() => [...G.RunManager.Instance.State.Players[0].PlayerCombatState.AllCards].filter(c => c.Id.Entry === 'BURN').length);
          assert.equal(burns, 3);
        } else {
          assert.ok(await target.evaluate(c => c.IsDead));
        }
        await target.dispose();
      } else if (name === 'kin') {
        const hp = await page.evaluate(() => {
          const cs = G.CombatManager.Instance.DebugOnlyGetState(), priest = cs.Enemies.find(c => c.Monster.Id.Entry === 'KIN_PRIEST').Monster;
          priest.SetMoveImmediate(priest.MoveStateMachine.States.get_Item('BEAM_MOVE'), true);
          return cs.Players[0].Creature.CurrentHp;
        });
        await press(page.locator('.end-turn-btn.shown'));
        await page.waitForFunction(hp => G.RunManager.Instance.State.Players[0].Creature.CurrentHp < hp, hp);
        await shot('hit');
        await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber >= 2);
      } else if (name === 'reattach' || name === 'phobia') {
        await page.waitForTimeout(650);
        await shot('alive');
        const target = await page.evaluateHandle(async () => {
          const cs = G.CombatManager.Instance.DebugOnlyGetState(), me = cs.Players[0], target = [...cs.HittableEnemies][0];
          target.SetCurrentHpInternal(1);
          window.playedCard = cs.CreateCard$Player_T1(G.StrikeIronclad, me);
          await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
          return target;
        });
        await playHandCard(page, { attack: true, cdp, target });
        await page.waitForFunction(c => c.IsDead, target);
        await shot('falling');
        await page.waitForTimeout(800);
        await shot('fallen');
        // Other segments survive. The defeated one skips a turn, then returns with health.
        for (let turn = 0; turn < 3 && await target.evaluate(c => c.IsDead); turn++) {
          const round = await page.evaluate(() => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber);
          await press(page.locator('.end-turn-btn.shown:not(.disabled)'));
          await page.waitForFunction(r => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber > r, round);
          await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
        }
        assert.ok(await target.evaluate(c => c.CurrentHp > 0));
        await shot('revived');
        await target.dispose();
      } else {
        await page.evaluate(async name => {
          const cs = G.CombatManager.Instance.DebugOnlyGetState(), me = cs.Players[0];
          await G.PlayerCmd.GainEnergy(6, me);
          if (name === 'segments') {
            for (const c of cs.Enemies) c.SetCurrentHpInternal(1);
            for (const c of [...me.PlayerCombatState.DrawPile.Cards]) await G.CardPileCmd.Add$CardModel_PileType_CardPilePosition_AbstractModel_Boolean(c, G.PileType.Discard);
          }
          window.playedCard = cs.CreateCard$Player_T1(G[name === 'segments' ? 'GrandFinale' : name], me);
          await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
        }, name);
        await shot('before');
        const talk = page.locator('.speech-bubble').filter({ hasText: '啵哔哔' });
        await playHandCard(page, { cdp, attack: name === 'ByrdSwoop' });
        if (name === 'ByrdSwoop') {
          await talk.locator('.speech-img').waitFor({ timeout: 12000 });
          await page.waitForTimeout(350);
          await shot('ready');
          assert.equal(await page.evaluate(() => G.RunManager.Instance.State.Players[0].GetRelic(G.Byrdpip_Relics).SwoopsPlayed), 6);
          await talk.waitFor({ state: 'detached' });
        } else if (name === 'segments') {
          await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState()?.Enemies.every(c => c.IsDead));
          await page.waitForTimeout(700);
          await shot('dissolve');
          await page.locator('.rewards-screen').waitFor();
          await shot('rewards');
        } else {
          await page.waitForFunction(() => G.RunManager.Instance.State.Players[0].Creature.Powers.some(p => p.Id.Entry === playedCard.Id.Entry + '_POWER'));
          await page.waitForTimeout(1700);
          await shot('active');
          await press(page.locator('.end-turn-btn.shown:not(.disabled)'));
          await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState()?.RoundNumber >= 2);
          await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
          await shot('next-turn');
        }
      }
      assert.deepEqual(errors, []);
      console.log('PASS', name);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
