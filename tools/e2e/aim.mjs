// Aim a selected attack by tapping the enemy across zoom, letterboxing and rotation.
// ENGINE=webkit|chromium CHROME=<chromium> URL=<preview> node tools/e2e/aim.mjs [screenshot directory]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { startRun } from './start.mjs';

const touch = process.env.TOUCH !== '0';
const engine = process.env.ENGINE ?? 'webkit', out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const browser = await ({ chromium, webkit })[engine].launch(engine === 'chromium' ? { executablePath: process.env.CHROME } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 }, hasTouch: touch, isMobile: touch });
  await page.goto(new URL('?seed=CONTINUE1&tutorials=off', process.env.URL ?? 'http://127.0.0.1:47174').href);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await startRun(page, { char: 1, touch });
  await page.locator('.map-screen .mp-normal.travelable').first()[touch ? 'tap' : 'click']();
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  const target = page.locator('.creature[data-side="enemy"]:not(.dead) .cr-hitbox').first();
  await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState();
    G.SaveManager.Instance.PrefsSave.ShowCardIndices = true;
    const enemy = [...state.HittableEnemies][0];
    enemy.SetMaxHpInternal(200); enemy.SetCurrentHpInternal(200);
    await G.PlayerCmd.GainEnergy(12, state.Players[0]);
  });
  for (const [width, height, aspect] of [
    [960, 540, 'SixteenByNine'], [1000, 600, 'SixteenByNine'], [1280, 720, 'SixteenByNine'],
    [1290, 540, 'Auto'], [840, 630, 'Auto'], [1920, 1080, 'SixteenByNine'],
  ]) for (const portrait of [false, true]) {
    const name = `${width}x${height}-${aspect}-${portrait ? 'portrait' : 'landscape'}`;
    await page.setViewportSize(portrait ? { width: height, height: width } : { width, height });
    const before = await page.evaluate(async aspect => {
      G.SaveManager.Instance.SettingsSave.AspectRatioSetting = G.AspectRatioSetting[aspect];
      window.dispatchEvent(new Event('resize'));
      const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0], pcs = me.PlayerCombatState;
      const card = state.CreateCard$Player_T1(G.StrikeIronclad, me);
      await G.CardPileCmd.AddGeneratedCardToCombat(card, G.PileType.Hand, me);
      window.playedCard = card;
      return { hp: [...state.HittableEnemies][0].CurrentHp, energy: pcs.Energy };
    }, aspect);
    const number = await page.waitForFunction(() => {
      const id = ui.room.Ui.Hand.GetCard(window.playedCard)?.id;
      const node = document.querySelector('[data-card-node="' + id + '"]');
      const label = node?.querySelector('.hand-index');
      if (node?.style.pointerEvents === 'auto' && label?.getClientRects().length) return label.textContent;
    }).then(handle => handle.jsonValue());
    await page.keyboard.press(number);
    await page.locator('.targeting-arrow').waitFor();
    if (out) await page.screenshot({ path: `${out}/${name}.png` });
    await target[touch ? 'tap' : 'click']();
    await page.waitForFunction(() => window.playedCard.Pile?.Type === G.PileType.Discard);
    const result = await page.evaluate(() => {
      const state = G.CombatManager.Instance.DebugOnlyGetState();
      return { hp: [...state.HittableEnemies][0].CurrentHp, energy: state.Players[0].PlayerCombatState.Energy };
    });
    assert.deepEqual(result, { hp: before.hp - 6, energy: before.energy - 1 }, name);
    console.log('OK', name);
  }
} finally { await browser.close(); }
