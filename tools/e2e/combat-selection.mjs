// CHROME=<chromium> URL=<production preview> node tools/e2e/combat-selection.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { playHandCard } from './pile-input.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
async function exercise(character, touch) {
  const viewport = touch ? { width: 960, height: 540 } : { width: 1600, height: 900 };
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
  const cdp = touch && await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const tap = locator => touch ? locator.tap() : locator.click();
  const grid = page.locator('.grid-screen');
  const confirm = grid.locator('.confirm-btn.shown');

  async function play(key, attack = false) {
    await page.evaluate(key => { window.playedCard = pileCase[key]; }, key);
    await playHandCard(page, { attack, cdp });
  }
  async function addSource(name) {
    await page.evaluate(async name => {
      const f = pileCase;
      f.source = await f.add(G[name], G.PileType.Hand);
    }, name);
  }
  async function open(name, attack) {
    await addSource(name);
    await play('source', attack);
    await grid.locator('.gh-card').first().waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('.grid-holder'));
    await page.keyboard.press('1');
    await grid.locator('.gh-card').first().waitFor();
    console.log(character, 'opened', name);
  }
  async function settled() {
    await page.waitForFunction(() => {
      const pcs = G.RunManager.Instance.State.Players[0].PlayerCombatState;
      const nodes = [...document.querySelectorAll('.combat .card-node, .global-cards .card-node')];
      return !document.querySelector('.grid-screen') && !pcs.PlayPile.Cards.length &&
        pcs.Hand.Cards.length === nodes.length && nodes.every(n => n.style.pointerEvents === 'auto' && +n.style.opacity > 0);
    });
  }
  async function select(index) { await tap(grid.locator('.gh-card').nth(index)); }
  async function returned() {
    await settled();
    assert.ok(await page.evaluate(() => document.activeElement?.matches('.combat-ui > .card-layer')), 'hand container regained focus');
  }
  async function stagePiles() {
    await page.evaluate(async () => {
      const state = G.CombatManager.Instance.DebugOnlyGetState(), player = state.Players[0];
      // Keep this fight open through multiple attacks and choices.
      for (const enemy of state.Enemies) { enemy.SetMaxHpInternal(120); enemy.SetCurrentHpInternal(120); }
      const add = async (type, pile) => {
        const c = state.CreateCard$Player_T1(type, player);
        await G.CardPileCmd.AddGeneratedCardToCombat(c, pile, player);
        return c;
      };
      const defend = player.Character.Id.Entry === 'FOOL' ? G.DefendFool : G.DefendIronclad;
      const discard = [];
      for (let i = 0; i < 3; i++) discard.push(await add(defend, G.PileType.Discard));
      const draw = await add(G.Hologram, G.PileType.Draw);
      await add(defend, G.PileType.Draw);
      window.pileCase = { player, add, discard, draw, followUp: discard[1] };
    });
  }
  try {
    await page.goto(new URL('?seed=CONTINUE1&tutorials=off', process.env.URL ?? 'http://127.0.0.1:5173').href);
    await page.waitForFunction(() => window.ui?.screen === 'menu');
    await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
    await startRun(page, { char: character === 'FOOL' ? 6 : 1, mode: 'standard' });
    await tap(page.locator('.map-screen .mp.travelable').first());
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => G.RunManager.Instance.State.Players[0].Character.Id.Entry), character);
    // Stage the available cards and enemies. Drag, pick, confirm, quit and continue through the UI.
    await stagePiles();
    await open('SecretTechnique', false);
    await tap(grid.locator('.peek-button'));
    await tap(grid.locator('.pile-btn.draw'));
    await tap(page.locator('.cards-screen .back-btn.shown'));
    await tap(grid.locator('.peek-button'));
    const title = await page.evaluate(() => pileCase.draw.Title);
    const drawCard = grid.locator('.gh-card').filter({ has: page.getByText(title, { exact: true }) });
    await tap(drawCard);
    await returned();
    assert.ok(await page.evaluate(() => pileCase.draw.Pile.Type === G.PileType.Hand));

    await open('NeowsFury', true);
    const matches = await page.evaluate(() => pileCase.discard.map(c => [...pileCase.player.PlayerCombatState.DiscardPile.Cards].indexOf(c)));
    assert.ok(matches.every(i => i >= 0));
    await select(matches[0]);
    await select(matches[0]);
    await select(matches[1]);
    await select(matches[2]);
    await select(matches[0]); // at the limit, the third card stays in discard
    await tap(confirm);
    await returned();
    assert.deepEqual(await page.evaluate(() => pileCase.discard.map(c => c.Pile.Type === G.PileType.Hand)), [false, true, true]);
    const block = await page.evaluate(() => pileCase.player.Creature.Block);
    await play('followUp');
    await settled();
    assert.ok(await page.evaluate(old => pileCase.followUp.Pile.Type === G.PileType.Discard && pileCase.player.Creature.Block > old, block));

    await open('NeowsFury', true);
    const before = await page.evaluate(() => pileCase.player.PlayerCombatState.DiscardPile.Cards.length);
    await tap(confirm); // the card allows taking zero
    await returned();
    assert.equal(await page.evaluate(() => pileCase.player.PlayerCombatState.DiscardPile.Cards.length), before);
    await tap(page.locator('.end-turn-btn.shown:not(.disabled)'));
    await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber === 2 &&
      document.querySelector('.end-turn-btn.shown:not(.disabled)'));
    // Interrupt a fresh choice. Continuing loads the room-entry save in this same page.
    await open('NeowsFury', true);
    await select(0);
    const old = await page.evaluateHandle(() => ({
      history: G.CombatManager.Instance.History, source: pileCase.source, discard: [...pileCase.player.PlayerCombatState.DiscardPile.Cards],
      floor: G.RunManager.Instance.State.TotalFloor, grid: document.querySelector('.grid-screen')
    }));
    await tap(page.locator('.tb-settings'));
    await tap(page.locator('.pause-menu .pause-btn').last());
    await page.locator('.mm-continue').waitFor();
    await tap(page.locator('.mm-continue'));
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    await settled();
    assert.ok(await old.evaluate(({ grid, floor, discard, history, source }) => !grid.isConnected &&
      ![...history.CardPlaysFinished].some(e => e.CardPlay.Card === source) &&
      G.RunManager.Instance.State.TotalFloor === floor && discard.every(c => c.Pile?.Type !== G.PileType.Hand)));
    // Change the discard pile in the restored fight and use a fresh selector.
    // A stale choice must not take a card, dismiss this grid, or block the next play.
    await stagePiles();
    await open('Hologram', false);
    await select(await page.evaluate(() => [...pileCase.player.PlayerCombatState.DiscardPile.Cards].indexOf(pileCase.followUp)));
    await returned();
    assert.deepEqual(await page.evaluate(() => pileCase.discard.map(c => c.Pile.Type === G.PileType.Hand)), [false, true, false]);
    await play('followUp');
    await settled();
    assert.ok(await page.evaluate(() => pileCase.player.Creature.Block > 0 && pileCase.followUp.Pile.Type === G.PileType.Discard));
    // A single eligible discard is taken by the card's rule without opening a grid.
    await page.evaluate(async () => {
      const f = pileCase, pile = f.player.PlayerCombatState.DiscardPile;
      for (const other of [...pile.Cards].filter(c => c !== f.followUp))
        await G.CardPileCmd.Add$CardModel_PileType_CardPilePosition_AbstractModel_Boolean(other, G.PileType.Draw);
    });
    await addSource('Hologram');
    await play('source');
    await page.waitForFunction(() => pileCase.followUp.Pile.Type === G.PileType.Hand);
    await settled();
    await old.dispose();
    assert.deepEqual(errors, []);
    console.log(character, touch ? 'touch' : 'mouse', 'passed filtered draw, peek, same-name choices, empty confirmation, interrupted save and follow-up play.');
  } catch (error) {
    console.error('Selection failed', character, errors, await page.evaluate(() => ({
      hand: [...G.RunManager.Instance.State.Players[0].PlayerCombatState.Hand.Cards].map(c => c.Title),
      discard: [...G.RunManager.Instance.State.Players[0].PlayerCombatState.DiscardPile.Cards].map(c => c.Title),
      source: window.playedCard?.Title, pile: G.PileType[window.playedCard?.Pile?.Type],
      energy: G.RunManager.Instance.State.Players[0].PlayerCombatState.Energy,
      plays: [...G.CombatManager.Instance.History.CardPlaysFinished].map(e => e.CardPlay.Card.Title),
      targets: [...document.querySelectorAll('.reticle.on')].map(e => e.closest('.creature')?.dataset.side),
      dragging: !!document.querySelector('.targeting-arrow:not([style*="display: none"])'),
      visibleCards: document.querySelectorAll('.combat .card-node').length, prompt: document.querySelector('.grid-screen')?.innerText
    })));
    throw error;
  } finally { await page.close(); }
}
try {
  await exercise('IRONCLAD', true);
  await exercise('FOOL', false);
} finally { await browser.close(); }
