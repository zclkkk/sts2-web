// CHROME=<chromium> URL=<preview> node tools/e2e/fool-combat.mjs [screenshot directory]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { playHandCard } from './pile-input.mjs';
import { startRun, travel } from './start.mjs';

const out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const url = new URL('?seed=CONTINUE1&tutorials=off&lang=zhs', process.env.URL ?? 'http://127.0.0.1:5173').href;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1797, height: 1011 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
  await startRun(page, { char: 6, mode: 'standard' });
  await travel(page);
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  const saved = await context.storageState({ indexedDB: true });
  const symbols = page.locator('.fool-melody-art'), bow = page.locator('.fool-bow');
  await page.waitForFunction(() => document.querySelector('.fool-bow')?.naturalWidth > 0);
  assert.equal(await symbols.count(), 0);
  const r = await bow.boundingBox();
  const clip = { x: Math.max(0, Math.round(r.x - 23)), y: Math.round(r.y - 16), width: 184, height: 257 };
  if (out) await page.screenshot({ path: join(out, 'fool-ready.png'), clip });
  async function playCard(page, name) {
    const attack = await page.evaluate(async name => {
      const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
      const card = state.CreateCard$Player_T1(G[name], me);
      await G.CardPileCmd.AddGeneratedCardToCombat(card, G.PileType.Hand, me);
      window.playedCard = card;
      return card.TargetType === G.TargetType.AnyEnemy;
    }, name);
    await playHandCard(page, { attack });
    await page.waitForFunction(() => {
      const pcs = G.RunManager.Instance.State.Players[0].PlayerCombatState;
      const nodes = document.querySelectorAll('.combat .card-node, .global-cards .card-node');
      return ![G.PileType.Hand, G.PileType.Play].includes(window.playedCard.Pile?.Type) &&
        nodes.length === pcs.Hand.Cards.length && [...nodes].every(n => n.style.pointerEvents === 'auto');
    });
  }
  await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    const target = [...state.Enemies][0];
    target.SetMaxHpInternal(240); target.SetCurrentHpInternal(240);
    await G.PlayerCmd.GainEnergy(5, me);
  });
  await playCard(page, 'QuickShot');
  await page.waitForFunction(() => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    return [...state.Enemies].some(e => G.ArrowCmd.CreatureIsImpaledByPlayersArrow(e, me)) &&
      me.PlayerCombatState.AvailableArrowCount === 0 && document.querySelector('.fool-arrow-slot')?.dataset.available === 'false';
  });
  const playedMelodies = [];
  for (const [name, melody] of [['KiRest', 'Ki'], ['ChoFirm', 'Cho'], ['WahTouch', 'Wah']]) {
    playedMelodies.push(melody);
    await playCard(page, name);
    await page.waitForFunction(expected => {
      const player = G.RunManager.Instance.State.Players[0];
      const played = ['Wah', 'Cho', 'Ki'].filter(tag => G.MelodyCmd.PlayedThisTurn(player, G.CardTag[tag]));
      const shown = [...document.querySelectorAll('.fool-melody-art')];
      return played.length === expected.length && expected.every(tag => played.includes(tag)) &&
        shown.length === expected.length && shown.every(e => expected.includes(e.dataset.melody) &&
        [...e.querySelectorAll('img')].every(img => img.complete && img.naturalWidth > 0)) &&
        new Set(shown.map(e => e.dataset.melody)).size === expected.length;
    }, playedMelodies);
  }
  await page.mouse.move(1000, 160);
  await page.waitForTimeout(550);
  if (out) await page.screenshot({ path: join(out, 'fool-three-melodies.png'), clip });
  await symbols.first().hover();
  await page.locator('.hover-tip-body').first().waitFor();
  await page.locator('.fool-arrow-slot').hover();
  await page.waitForFunction(() => document.querySelector('.hover-tip-title')?.textContent.includes('箭'));
  await playCard(page, 'Recall');
  await playCard(page, 'Quiver');
  await page.waitForFunction(() => {
    const pcs = G.RunManager.Instance.State.Players[0].PlayerCombatState;
    return pcs.AvailableArrowCount === 2 && document.querySelectorAll('.fool-arrow-slot[data-available="true"]').length === 2;
  });
  await page.locator('.end-turn-btn.shown:not(.disabled)').click();
  await symbols.first().waitFor({ state: 'detached' });
  console.log('Desktop: arrow shot and returned, two available arrows, matching melody icons, tooltips and turn reset');

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true,
    isMobile: true, reducedMotion: 'reduce', storageState: saved });
  phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(url);
  await phone.locator('.mm-continue').tap({ timeout: 60000 });
  await phone.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await phone.waitForFunction(() => document.querySelector('.fool-bow')?.naturalWidth > 0 &&
    [...document.querySelectorAll('.card-inner img[src*="energy_fool"]')].some(img => img.complete && img.naturalWidth));
  const bounds = await phone.locator('.fool-combat-panel').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 391 && bounds.y + bounds.height <= 845);
  console.log('Touch: restored combat, Fool energy badges, native HUD fits, reduced motion');
  await context.close();
  await phone.context().close();
  const other = await browser.newPage();
  other.on('pageerror', e => errors.push(e.message));
  await other.goto(url);
  await other.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await other.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
  await startRun(other, { char: 1, mode: 'standard' });
  await travel(other);
  await other.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  assert.equal(await other.locator('.fool-combat-panel').count(), 0);
  await playCard(other, 'Quiver');
  await other.locator('.fool-arrow-slot[data-available="true"]').waitFor();
  console.log('Ironclad: acquiring an arrow during combat reveals the HUD');
  await inspectCombatArt(other);
  assert.deepEqual(errors, []);
} finally { await browser.close(); }

// Inspect a staged relic, power and afflicted Ancient skill through their ordinary UI.
async function inspectCombatArt(page) {
  const titles = await page.evaluate(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), me = state.Players[0];
    await G.RelicCmd.Obtain$2(G.Ocarina, me);
    await G.PowerCmd.Apply$PlayerChoiceContext_Creature_Decimal_Creature_CardModel_Boolean_T1(
      G.AimPower, G.ThrowingPlayerChoiceContext.$new(), me.Creature, 1, me.Creature, null);
    const ancient = [...G.ModelDb.AllCards].find(c => c.Rarity === G.CardRarity.Ancient && c.Type === G.CardType.Skill);
    const card = state.CreateCard$Player_T1(ancient.constructor, me);
    await G.CardCmd.Afflict$CardModel_Decimal_T1(G.Tainted, card, 1);
    await G.CardPileCmd.AddGeneratedCardToCombat(card, G.PileType.Draw, me);
    return { card: card.Title, relic: G.ModelDb.Relic(G.Ocarina).Title.GetFormattedText(), power: G.ModelDb.Power(G.AimPower).Title.GetFormattedText() };
  });
  for (const [selector, icon, expected] of [
    ['.relic-holder', '.relic-img', titles.relic],
    ['.creature[data-side="ally"] .power', '.power-icon', titles.power],
  ]) {
    const item = page.locator(selector).last();
    await item.hover();
    await page.locator('.hover-tip-title').filter({ hasText: expected }).first().waitFor();
    assert.notEqual(await item.locator(icon).evaluate(el => getComputedStyle(el).backgroundImage), 'none');
  }
  await page.locator('.pile-btn.draw').click();
  const card = page.locator('.cards-screen .gh-card').filter({ has: page.getByText(titles.card, { exact: true }) });
  await card.scrollIntoViewIfNeeded();
  await card.hover();
  assert.ok(await card.evaluate(el => [...el.querySelectorAll('.card-inner > div')]
    .some(layer => getComputedStyle(layer).maskImage !== 'none')), 'Ancient portrait has a mask');
  const overlay = card.locator('.tainted-card');
  await overlay.waitFor();
  // Compare the painted canvas across frames to catch a blank or frozen effect.
  await overlay.evaluate(canvas => new Promise((resolve, reject) => {
    const ctx = canvas.getContext('2d'), start = performance.now();
    let first;
    function sample() {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let alpha = 0;
      for (let i = 3; i < pixels.length; i += 52) alpha += pixels[i];
      if (alpha > 0 && first && alpha !== first) return resolve();
      if (alpha > 0) first = alpha;
      if (performance.now() - start > 10000) return reject(new Error('Tainted card never animated'));
      requestAnimationFrame(sample);
    }
    sample();
  }));
  await page.locator('.cards-screen .back-btn.shown').click();
  console.log('Inspected combat icons and an Ancient card with a moving Tainted overlay');
}
