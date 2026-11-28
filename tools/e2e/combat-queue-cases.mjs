import assert from 'node:assert/strict';

export async function exerciseRapidPair(page, play, waitForHand) {
  const before = await page.evaluateHandle(() => {
    const player = G.RunManager.Instance.State.Players[0], target = [...player.Creature.CombatState.Enemies][0];
    return { target, hp: target.CurrentHp, block: player.Creature.Block, energy: player.PlayerCombatState.Energy };
  });
  assert.ok(await play('STRIKE_FOOL'));
  assert.ok(await play('DEFEND_FOOL'));
  await waitForHand(1, 3);
  assert.deepEqual(await before.evaluate(({ target, hp, block, energy }) => {
    const player = G.RunManager.Instance.State.Players[0];
    return [hp - target.CurrentHp, player.Creature.Block - block, energy - player.PlayerCombatState.Energy];
  }), [6, 5, 2]);
  await before.dispose();
}

export async function exerciseQueue(page, drag, waitForHand) {
  const fixture = await page.evaluateHandle(async () => {
    const state = G.CombatManager.Instance.DebugOnlyGetState(), pcs = state.Players[0].PlayerCombatState;
    const [wounded, survivor] = [...state.HittableEnemies].sort((a, b) => a.CurrentHp - b.CurrentHp);
    wounded.LoseBlockInternal(wounded.Block);
    wounded.SetCurrentHpInternal(1);
    // Swap existing cards between piles to keep deck and hand size unchanged.
    // Neow's opening reward can change the third turn's draw.
    const strike = c => c.Id.Entry === 'STRIKE_FOOL';
    const move = (c, pile) => G.CardPileCmd.Add$CardModel_PileType_CardPilePosition_AbstractModel_Boolean(c, pile);
    const missing = 3 - [...pcs.Hand.Cards].filter(strike).length;
    const reserve = [...pcs.DrawPile.Cards, ...pcs.DiscardPile.Cards].filter(strike);
    for (let i = 0; i < missing; i++) {
      const other = [...pcs.Hand.Cards].find(c => !strike(c));
      const origin = reserve[i].Pile.Type;
      await move(other, origin);
      await move(reserve[i], G.PileType.Hand);
    }
    return { wounded, survivor, hp: survivor.CurrentHp, energy: pcs.Energy };
  });
  await waitForHand(3, 5);
  const { wounded, survivor } = await fixture.evaluate(f => ({ wounded: f.wounded.CombatId, survivor: f.survivor.CombatId }));
  // Hold execution so both real drags hit a living enemy on machines of any speed.
  // Read the model under each drag only to identify the two otherwise identical cards.
  async function queueStrike(target, requested) {
    const model = requested ?? await page.evaluateHandle(() => ui.room.Ui.Hand.ActiveHolders.find(h => h.CardModel.Id.Entry === 'STRIKE_FOOL').CardModel);
    assert.ok(await drag('STRIKE_FOOL', target, model));
    return model;
  }
  await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Pause());
  let first, second;
  try {
    first = await queueStrike(wounded);
    second = await queueStrike(wounded);
  } finally { await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Unpause()); }
  await waitForHand(3, 4);
  assert.ok(await page.evaluate(({ f, first, second }) => {
    const pcs = G.RunManager.Instance.State.Players[0].PlayerCombatState;
    return first !== second && f.wounded.IsDead && f.survivor.CurrentHp === f.hp &&
      pcs.Energy === f.energy - 1 && [...pcs.DiscardPile.Cards].includes(first) && [...pcs.Hand.Cards].includes(second);
  }, { f: fixture, first, second }));
  // Drag the returned instance at the survivor and submit End Turn with the next play queued.
  await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Pause());
  const past = await page.evaluate(() => [...G.CombatManager.Instance.History.CardPlaysFinished].length);
  let last;
  try {
    await queueStrike(survivor, second);
    last = await queueStrike(survivor);
    await page.locator('.end-turn-btn.shown:not(.disabled)')[process.env.TOUCH === '1' ? 'tap' : 'click']();
  } finally { await page.evaluate(() => G.RunManager.Instance.ActionExecutor.Unpause()); }
  await waitForHand(4, 5);
  const result = await page.evaluate(({ second, last, past, f }) => {
    const plays = [...G.CombatManager.Instance.History.CardPlaysFinished].slice(past);
    return { played: plays.length, returnedStrikeFirst: plays[0]?.CardPlay.Card === second,
      nextStrikeSecond: plays[1]?.CardPlay.Card === last, damagedSurvivor: f.survivor.CurrentHp < f.hp };
  }, { second, last, past, f: fixture });
  assert.deepEqual(result, { played: 2, returnedStrikeFirst: true, nextStrikeSecond: true, damagedSurvivor: true });
}
