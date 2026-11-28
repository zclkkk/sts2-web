// Take a map node, strike both claws, then survive a charge, rocket and recharge at normal speed.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { film } from './short-scene.mjs';
import { openAudioProfile, recordOutput } from './game-audio.mjs';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';
const touch = process.env.TOUCH === '1', dir = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, isMobile: touch, hasTouch: touch });
  const errors = [];
  page.on('pageerror', e => {
    errors.push(e.message);
    console.error(e);
  });
  page.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0, 450)); });
  const cdp = touch && await page.context().newCDPSession(page);
  const press = loc => loc[touch ? 'tap' : 'click']();
  const shot = tag => page.screenshot({ path: dir + '/crab-' + tag + '.png' });
  page.setDefaultTimeout(90000);

  await openAudioProfile(page, 'sfx');
  await startRun(page, { touch, char: 4 });
  await page.evaluate(() => {
    const run = G.RunManager.Instance.State, rooms = run.Act.GetRoomsDebug(), player = run.Players[0].Creature;
    G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal;
    player.SetMaxHpInternal(600);
    player.SetCurrentHpInternal(600);
    for (const point of run.Map.StartingMapPoint.Children) point.PointType = G.MapPointType.Monster;
    rooms.normalEncounters[rooms.normalEncountersVisited % rooms.normalEncounters.length] = G.ModelDb.Encounter(G.KaiserCrabBoss);
  });
  await press(page.locator('.map-screen .travelable').first());
  const end = page.locator('.end-turn-btn.shown:not(.disabled)');
  await end.waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  await shot('idle');
  await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    window.playedCard = state.CreateCard$Player_T1(G.ReaperForm, me);
    playedCard.EnergyCost.SetThisTurnOrUntilPlayed(0);
    await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
  });
  await playHandCard(page, { cdp });
  await page.waitForFunction(() => G.RunManager.Instance.State.Players[0].Creature.HasPower$_T1(G.ReaperFormPower));
  await shot('form');
  for (const [index, targetName] of ['ROCKET', 'CRUSHER'].entries()) {
    const target = await page.evaluateHandle(async ({ targetName, index }) => {
      const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
      if (index === 0) await G.PowerCmd.Apply$PlayerChoiceContext_Creature_Decimal_Creature_CardModel_Boolean_T1(G.DuplicationPower, G.ThrowingPlayerChoiceContext.$new(), me.Creature, 1, me.Creature, null);
      window.playedCard = state.CreateCard$Player_T1(G.StrikeIronclad, me);
      await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
      return state.Enemies.find(c => c.Monster.Id.Entry === targetName);
    }, { targetName, index });
    const hp = await target.evaluate(c => c.CurrentHp);
    const stopFilm = index === 0 && await film(page, dir + '/crab-repeat');
    await playHandCard(page, { attack: true, cdp, target });
    await page.waitForFunction(({ c, hp }) => c.CurrentHp < hp, { c: target, hp });
    await shot(targetName + '-hit');
    await page.waitForFunction(() => playedCard.Pile?.Type === G.PileType.Discard);
    if (index === 0) assert.ok(await target.evaluate((c, h) => h - c.CurrentHp >= 12, hp), 'both repeats damage the claw');
    if (stopFilm) await stopFilm();
    await shot(targetName + '-discard');
    await target.dispose();
  }
  await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    await G.PowerCmd.Apply$PlayerChoiceContext_Creature_Decimal_Creature_CardModel_Boolean_T1(G.RollingBoulderPower, G.ThrowingPlayerChoiceContext.$new(), me.Creature, 5, me.Creature, null);
  });
  for (const [i, move] of ['CHARGE_UP_MOVE', 'ROCKET_CLAW_MOVE', 'RECHARGE_MOVE'].entries()) {
    const round = await page.evaluate(move => {
      const state = G.CombatManager.Instance.DebugOnlyGetState(), rocket = state.Enemies.find(c => c.Monster.Id.Entry === 'ROCKET').Monster;
      rocket.SetMoveImmediate(rocket.MoveStateMachine.States.get_Item(move), true);
      window.boulderFrames = [];
      const round = state.RoundNumber;
      const sample = () => {
        const power = state.Players[0].Creature.GetPower$_T1(G.RollingBoulderPower);
        boulderFrames.push([performance.now(), ...state.Enemies.map(c => c.CurrentHp), power.Amount]);
        if (!window.stopBoulder) requestAnimationFrame(sample);
      };
      window.stopBoulder = false;
      sample();
      return round;
    }, move);
    const enemyX = await page.evaluate(() => [...G.CombatManager.Instance.DebugOnlyGetState().Enemies].map(c =>
      ui.room.GetCreatureNode(c).overlay.querySelector('.cr-hitbox').getBoundingClientRect().left));
    const stopFilm = await film(page, dir + '/crab-' + move);
    await press(end);
    await page.waitForTimeout(550);
    await shot(move + '-action');
    await page.waitForFunction(r => G.CombatManager.Instance.DebugOnlyGetState()?.RoundNumber > r, round);
    await page.waitForFunction(a => G.RunManager.Instance.State.Players[0].Creature.GetPower$_T1(G.RollingBoulderPower).Amount > a, 5 + i * 5);
    await end.waitFor();
    const frames = await page.evaluate(() => {
      window.stopBoulder = true;
      return boulderFrames;
    });
    const changes = frames.filter((row, n) => n && row.slice(1).some((v, k) => v !== frames[n - 1][k + 1]));
    assert.ok(changes.length >= 3, JSON.stringify(changes));
    const hits = [1, 2].map(k => frames.find(f => f[k] < frames[0][k])?.[0]);
    assert.ok(hits.every(Number.isFinite) && Math.sign(hits[0] - hits[1]) === Math.sign(enemyX[0] - enemyX[1]) && hits[0] !== hits[1] && changes.at(-1)[0] > Math.max(...hits), JSON.stringify(changes));
    await stopFilm();
    await shot(move + '-settled');
    if (i === 0) await recordOutput(page, dir + '/crab-charged-loop.webm');
  }
  await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    for (const c of state.HittableEnemies) { c.SetCurrentHpInternal(1); }
    window.playedCard = state.CreateCard$Player_T1(G.Whirlwind, me);
    await G.CardPileCmd.AddGeneratedCardToCombat(playedCard, G.PileType.Hand, me);
  });
  await playHandCard(page, { cdp });
  await page.waitForTimeout(450);
  await shot('defeat');
  await page.locator('.rewards-screen').waitFor();
  await shot('rewards');
  assert.deepEqual(errors, []);
  console.log('OK Kaiser Crab, facing, repeat and staggered boulder impacts');
} finally { await browser.close(); }
