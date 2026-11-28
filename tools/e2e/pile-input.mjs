// Drag the staged card instance from its actual hand holder in a landscape viewport.
export async function handPoint(page) {
  // Identify the requested instance once. Aim from rendered DOM geometry so fanning,
  // hover and overlapping copies cannot redirect the pointer to a different card.
  const nodeId = await page.waitForFunction(() => ui.room.Ui.Hand.GetCard(window.playedCard)?.id).then(h => h.jsonValue());
  const previous = await page.evaluateHandle(() => ({ x: NaN, y: NaN }));
  const at = await page.waitForFunction(({ id, previous }) => {
    const node = document.querySelector('[data-card-node="' + id + '"]');
    if (!node || node.style.pointerEvents !== 'auto') return;
    const rect = node.getBoundingClientRect(), stage = document.querySelector('.stage-root').getBoundingClientRect();
    const stable = Math.abs(rect.x - previous.x) < 1 && Math.abs(rect.y - previous.y) < 1;
    previous.x = rect.x;
    previous.y = rect.y;
    if (!stable) return;
    const x = rect.x, y = Math.min(rect.y, stage.bottom - 15);
    if (document.elementFromPoint(x, y)?.closest('.card-node') === node) return { x, y };
  }, { id: nodeId, previous }).then(h => h.jsonValue());
  await previous.dispose();
  return { at, nodeId };
}

export async function playHandCard(page, { attack = false, cdp, target } = {}) {
  const viewport = page.viewportSize();
  if (!cdp) await page.mouse.move(8, 8);
  const { at, nodeId } = await handPoint(page);
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const pointer = async (type, point) => {
    if (cdp) return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1 }] : [] });
    if (point) await page.mouse.move(point.x, point.y);
    if (type === 'touchStart') await page.mouse.down();
    if (type === 'touchEnd') await page.mouse.up();
  };
  await pointer('touchStart', at);
  await page.waitForFunction(id => document.querySelector('[data-card-node="' + id + '"]')?.style.pointerEvents === 'none', nodeId);

  await pointer('touchMove', center);
  if (attack) {
    await page.locator('.targeting-arrow').waitFor();
    const hit = await page.evaluate(target => {
      const enemy = target ?? [...G.CombatManager.Instance.DebugOnlyGetState().HittableEnemies].sort((a,b) => b.CurrentHp - a.CurrentHp)[0];
      const r = ui.room.GetCreatureNode(enemy).overlay.querySelector('.cr-hitbox').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, target);
    await pointer('touchMove', hit);
  } else {
    const self = await page.evaluate(() => window.playedCard.TargetType === G.TargetType.Self);
    await page.locator(self ? '.creature[data-side="ally"] .reticle.on' : '.creature .reticle.on').first().waitFor({ state: 'attached' });
  }
  await pointer('touchEnd');
}

// Shorten the fight on the way to the Blitz shop, then play the winning card and leave the rewards.
export async function advanceBlitzFight(page, touch) {
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await page.evaluate(async () => {
    const combat = G.CombatManager.Instance.DebugOnlyGetState(), me = combat.Players[0];
    for (const enemy of combat.HittableEnemies) enemy.SetCurrentHpInternal(1);
    window.playedCard = combat.CreateCard$Player_T1(G.Whirlwind, me);
    await G.CardPileCmd.AddGeneratedCardToCombat(window.playedCard, G.PileType.Hand, me);
  });
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  try { await playHandCard(page, { cdp }); } finally { await cdp?.detach(); }
  await page.locator('.rewards-screen .proceed-btn.shown')[touch ? 'tap' : 'click']();
}
