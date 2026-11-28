// CHROME=<chromium> URL=<production preview> node tools/e2e/first-combat-hand.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { playHandCard } from './pile-input.mjs';
import { startRun } from './start.mjs';
import { exerciseQueue, exerciseRapidPair } from './combat-queue-cases.mjs';

const touch = process.env.TOUCH === '1';
const activate = touch ? 'tap' : 'click';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1920, height: 927 }, hasTouch: touch, isMobile: touch });
const cdp = touch && await page.context().newCDPSession(page);
const errors = [];
let combatDeckSize;
page.on('pageerror', error => errors.push(error.message));
const consoleErrors = [];
page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });

// A hand can contain several copies of Strike. Check the card instances as well as the visible count.
async function waitForHand(round, count) {
  await page.waitForFunction(([round, count, deckSize]) => {
    const combat = G.CombatManager.Instance.DebugOnlyGetState(), pcs = combat.Players[0].PlayerCombatState;
    const allCards = [...pcs.AllPiles].flatMap(p => [...p.Cards]);
    const nodes = [...document.querySelectorAll('.combat .card-node, .global-cards .card-node')];
    return combat.RoundNumber === round && pcs.Phase === G.PlayerTurnPhase.Play &&
      allCards.length === deckSize && new Set(allCards).size === deckSize &&
      !pcs.PlayPile.Cards.length && pcs.Hand.Cards.length === count && nodes.length === count &&
      nodes.every(n => n.style.pointerEvents === 'auto' && Number(n.style.opacity) > 0);
  }, [round, count, combatDeckSize]);
}

async function dragCard(entry, { cancel = '', queuedTargetId, model: requested = null, fast = false } = {}) {
  const queueOnly = queuedTargetId !== undefined;
  if (!touch) await page.mouse.move(8, 8);
  const before = await page.evaluate(({entry, queuedTargetId, requested}) => {
    const hand = ui.room.Ui.Hand;
    const holder = requested ? hand.GetCardHolder(requested) : hand.ActiveHolders.find(h => h.CardModel.Id.Entry === entry);
    if (!holder) return null;
    const model = holder.CardModel, player = model.Owner;
    window.playedCard = model;
    const enemies = [...model.CombatState.HittableEnemies];
    // Shoot a healthy enemy so the arrow remains impaled instead of returning on a kill.
    const target = queuedTargetId !== undefined ? enemies.find(e => e.CombatId === queuedTargetId) : entry === 'FOOLISH_SHOT' ? enemies.reduce((a, b) => a.CurrentHp >= b.CurrentHp ? a : b) : enemies[0];
    const hit = ui.room.GetCreatureNode(target).overlay.querySelector('.cr-hitbox').getBoundingClientRect();
    const rect = document.querySelector('.stage-root').getBoundingClientRect();
    return { x: rect.left + holder.GlobalPosition.X * rect.width / 1920,
      y: Math.min(rect.bottom - 15, rect.top + holder.GlobalPosition.Y * rect.height / 1080),
      count: player.PlayerCombatState.Hand.Cards.length, energy: player.PlayerCombatState.Energy,
      block: player.Creature.Block, arrows: player.PlayerCombatState.AvailableArrowCount, hp: target.CurrentHp, targetId: target.CombatId, enemy: [hit.x + hit.width / 2, hit.y + hit.height / 2],
      round: model.CombatState.RoundNumber, available: [...document.querySelectorAll('.combat .card-node')].filter(n => n.style.pointerEvents === 'auto').length };
  }, {entry, queuedTargetId, requested});
  if (!before) return false;
  const attack = entry !== 'DEFEND_FOOL';
  if (touch) {
    const target = await page.evaluateHandle(id => [...G.CombatManager.Instance.DebugOnlyGetState().HittableEnemies].find(c => c.CombatId === id), before.targetId);
    try { await playHandCard(page, { attack, cdp, target }); } finally { await target.dispose(); }
  } else {
    const dest = attack ? before.enemy : [800, 490];
    await page.mouse.move(before.x, before.y);
    await page.mouse.down();
    await page.mouse.move(...(cancel === 'click-mode' ? [800, 490] : dest), { steps: fast ? 2 : 15 });
    if (attack) await page.locator('.targeting-arrow').waitFor();
    if (fast && !attack) await page.waitForFunction(() => {
      return !!document.querySelector('.creature[data-side=ally] .reticle.on');
    });
    if (cancel) {
      // Release over empty space to enter the original click-to-target mode, then cancel.
      if (cancel === 'click-mode') await page.mouse.up();
      await page.locator('.targeting-arrow').waitFor();
      await page.mouse.down({ button: 'right' });
      await page.mouse.up({ button: 'right' });
      if (cancel === 'chord') await page.mouse.up();
      await page.locator('.targeting-arrow').waitFor({ state: 'hidden' });
      await waitForHand(before.round, before.count);
      assert.equal(await page.evaluate(() => G.RunManager.Instance.State.Players[0].PlayerCombatState.Energy), before.energy);
      return true;
    }
    await page.mouse.up();
  }
  if (fast) return true;
  if (queueOnly) {
    await page.waitForFunction(available => [...document.querySelectorAll('.combat .card-node')]
      .filter(n => n.style.pointerEvents === 'auto').length === available - 1, before.available);
    return true;
  }
  await page.waitForFunction(({ attack, before }) => {
    const combat = G.CombatManager.Instance.DebugOnlyGetState(), player = combat.Players[0];
    return player.PlayerCombatState.Energy === before.energy - 1 &&
      (attack ? ([...combat.Enemies].find(e => e.CombatId === before.targetId)?.CurrentHp ?? 0) < before.hp : player.Creature.Block > before.block);
  }, { attack, before });
  if (entry === 'FOOLISH_SHOT') {
    await page.waitForFunction(({arrows, targetId}) => {
      const state = G.CombatManager.Instance.DebugOnlyGetState(), player = state.Players[0], pcs = player.PlayerCombatState;
      const target = [...state.Enemies].find(e => e.CombatId === targetId);
      return target && G.ArrowCmd.CreatureIsImpaledByPlayersArrow(target, player) && pcs.AvailableArrowCount === arrows - 1 &&
        document.querySelector('.fool-quiver')?.getAttribute('aria-label')?.endsWith(pcs.AvailableArrowCount + ' / ' + pcs.Arrows.length);
    }, before);
    console.log('Foolish Shot hit, impaled its target, and updated the quiver.');
  }
  await waitForHand(before.round, before.count - 1);
  if (!touch) await page.mouse.move(20, 20);
  return true;
}

try {
  const url = new URL('?seed=CONTINUE1&tutorials=off', process.env.URL ?? 'http://127.0.0.1:5173');
  await page.goto(url.href);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await startRun(page, { char: 6, touch });
  await page.locator('.mp.travelable').first()[activate]();
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await page.locator('.transition-rect').waitFor({ state: 'hidden' });
  combatDeckSize = await page.evaluate(() => {
    const state = G.CombatManager.Instance.DebugOnlyGetState();
    // Keep both targets alive through the ordinary plays before staging the cancellation.
    for (const enemy of state.HittableEnemies) {
      enemy.SetMaxHpInternal(60);
      enemy.SetCurrentHpInternal(60);
    }
    return state.Players[0].Deck.Cards.length;
  });
  const played = new Set();
  for (const round of [1, 2]) {
    await waitForHand(round, 5);
    if (!touch && round === 1) {
      assert.ok(await dragCard('STRIKE_FOOL', {cancel: 'click-mode'}));
      assert.ok(await dragCard('STRIKE_FOOL', {cancel: 'chord'}));
    }
    if (round === 1) {
      await exerciseRapidPair(page, entry => dragCard(entry, {fast: true}), waitForHand);
      played.add('STRIKE_FOOL');
      played.add('DEFEND_FOOL');
    } else for (const entry of ['STRIKE_FOOL', 'DEFEND_FOOL', 'FOOLISH_SHOT']) {
      if (await dragCard(entry)) played.add(entry);
    }
    const result = await page.evaluate(() => {
      const pcs = G.RunManager.Instance.State.Players[0].PlayerCombatState;
      return { hand: pcs.Hand.Cards.length, draw: pcs.DrawPile.Cards.length, discard: pcs.DiscardPile.Cards.length, energy: pcs.Energy };
    });
    console.log('Round', round, result);
    await page.locator('.end-turn-btn.shown:not(.disabled)')[activate]();
  }
  await waitForHand(3, 5);
  console.log('Round 3 dealt five cards. Unique combat cards:', combatDeckSize);
  assert.deepEqual(played, new Set(['STRIKE_FOOL', 'DEFEND_FOOL', 'FOOLISH_SHOT']));
  assert.deepEqual(consoleErrors, []);
  await exerciseQueue(page, (entry, target, model) => dragCard(entry, {queuedTargetId: target, model}), waitForHand);
  assert.deepEqual(errors, []);
  // The original rule logs cancellation if the queued target died before execution.
  assert.ok(consoleErrors.length <= 1, consoleErrors.join('\n'));
  for (const message of consoleErrors) assert.match(message, /^\[ERROR\] GameAction PlayCardAction card: .*STRIKE_FOOL.* finished execution, but was in state Canceled!/);
  console.log(touch ? 'Touch' : 'Mouse', 'passed rapid plays, dead target, follow-up and redeal.');
} finally {
  await browser.close();
}
