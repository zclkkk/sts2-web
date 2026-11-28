// Run one or all characters via the normal Standard menu and first map node.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun } from './start.mjs';
import { handPoint, playHandCard } from './pile-input.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const characters = ['Ironclad', 'Silent', 'Defect', 'Necrobinder', 'Regent', 'Fool'];
const fights = { Ironclad: 'GremlinMercNormal', Defect: 'OvicopterNormal', Necrobinder: 'GremlinMercNormal', Regent: 'TestSubjectBoss' };

// Only the optional photograph controls playback. Hold a real, partially erased
// frame long enough for Chromium to paint and capture it, including the particles.
async function photographExhaust(page, dir, play) {
  await page.evaluate(() => {
    window.exhaustPhotograph = new Promise(resolve => {
      const observer = new MutationObserver(() => {
        const body = document.querySelector('.card-body[style*="card-exhaust-"]');
        const cutoff = body?.querySelector('feFuncA')?.getAttribute('intercept');
        if (!cutoff) return;
        // The mask is moving from the top toward the bottom. Slow playback until
        // its leading edge is crossing the artwork; pause the clock at that frame.
        if (Number(cutoff) > -240) {
          G.$.setEngineTimeScale(.15);
          return;
        }
        observer.disconnect();
        G.$.setEngineTimeScale(0);
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
      });
      window.stopExhaustPhotograph = () => observer.disconnect();
      observer.observe(document.querySelector('.combat'), { childList: true, attributes: true, subtree: true });
    });
  });
  const capture = async () => {
    await page.waitForFunction(() => window.exhaustPhotograph, undefined, { timeout: 30000 });
    await page.screenshot({ path: dir + '/exhaust.png' });
  };
  try {
    await Promise.all([capture(), play()]);
  } finally {
    await page.evaluate(() => {
      window.stopExhaustPhotograph?.();
      G.$.setEngineTimeScale(1);
      delete window.stopExhaustPhotograph;
      delete window.exhaustPhotograph;
    });
  }
}

async function battle(character, touch) {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1440, height: 810 }, hasTouch: touch });
  page.setDefaultTimeout(60000);
  const cdp = touch && await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', message => {
    if (message.type() === 'error' && /render failed|TypeError:|ReferenceError:/.test(message.text()))
      errors.push(message.text());
  });
  const act = target => target[touch ? 'tap' : 'click']();
  const tap = selector => act(page.locator(selector).first());
  const ok = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 20000 });
  const val = (fn, arg) => page.evaluate(fn, arg);
  const log = s => console.log((touch ? 'touch ' : 'mouse ') + character + ' ' + s);
  try {
    await page.goto((process.env.URL ?? 'http://127.0.0.1:47173') + '/?seed=CONTINUE1&tutorials=off&lang=eng');
    await ok(() => window.ui?.screen === 'menu');
    const char = await val(name => {
      G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Fast;
      return [...G.UnlockState.all.Characters].findIndex(c => c.Id.Entry === name.toUpperCase()) + 1;
    }, character);
    assert.ok(char);
    await startRun(page, { char, touch });
    if (character === 'Necrobinder') await val(async () => {
      const player = G.RunManager.Instance.State.Players[0];
      // A player can lose the phylactery. Keep death observable across the turn, then resummon by playing Bodyguard.
      const relic = player.Relics.find(r => r instanceof G.BoundPhylactery);
      if (relic) await G.RelicCmd.Remove(relic);
    });
    if (fights[character]) await val(name => {
      const rooms = G.RunManager.Instance.State.Act.GetRoomsDebug();
      rooms.normalEncounters[rooms.normalEncountersVisited % rooms.normalEncounters.length] = G.ModelDb.Encounter(G[name]);
    }, fights[character]);
    await tap('.mp.travelable');
    await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
    await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    await val(async () => {
      window.me = G.RunManager.Instance.State.Players[0];
      window.combat = me.Creature.CombatState;
      window.piles = me.PlayerCombatState;
      window.addFixture = async (name, pile = G.PileType.Hand) => {
        const c = combat.CreateCard$Player_T1(G[name], me);
        await G.CardPileCmd.AddGeneratedCardToCombat(c, pile, me);
        return c;
      };
      for (const enemy of combat.HittableEnemies) { enemy.SetMaxHpInternal(300); enemy.SetCurrentHpInternal(300); }
      await G.PlayerCmd.GainEnergy(20, me);
    });
    assert.equal(await val(() => me.Character.Id.Entry), character.toUpperCase());
    const settle = () => ok(() => {
      const nodes = [...document.querySelectorAll('.combat .card-node, .global-cards .card-node')];
      return nodes.length === piles.Hand.Cards.length && nodes.every(n => n.style.pointerEvents === 'auto');
    });
    const add = name => page.evaluateHandle(name => addFixture(name), name);
    const drag = async (card, target) => {
      const attack = await val(c => { window.playedCard = c; return c.TargetType === G.TargetType.AnyEnemy; }, card);
      await playHandCard(page, { attack, cdp, target });
    };
    const play = async (name, target) => {
      const card = await add(name);
      await drag(card, target);
      await ok(c => !c.Pile || ![G.PileType.Hand, G.PileType.Play].includes(c.Pile.Type), card);
      await settle();
      return card;
    };
    const end = async () => {
      const turn = await val(() => combat.RoundNumber);
      await tap('.end-turn-btn.shown:not(.disabled)');
      await ok(n => combat.RoundNumber > n && document.querySelector('.end-turn-btn.shown:not(.disabled)'), turn);
      await settle();
    };
    const pick = async card => {
      await val(c => { window.playedCard = c; }, card);
      if (!touch) await page.mouse.move(5, 5);
      const { at } = await handPoint(page);
      if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
      await tap('.combat .confirm-btn.shown');
    };
    const roomFor = count => val(async count => {
      while (piles.Hand.Cards.length > count)
        await G.CardPileCmd.Add$CardModel_PileType_CardPilePosition_AbstractModel_Boolean(piles.Hand.Cards.at(-1), G.PileType.Draw);
    }, count);
    log('entered ' + await val(() => combat.Encounter.Id.Entry));
    const cases = { Ironclad: ironclad, Silent: silent, Defect: defect, Regent: regent, Necrobinder: necrobinder, Fool: fool };
    await cases[character]();
    assert.deepEqual(errors, []);
    log('PASS');

    async function ironclad() {
      await play('FeelNoPain');
      const block = await val(() => me.Creature.Block);
      const attack = await add('Shiv');
      // Capture the live dissolve during the drag regression; card identity and the following play verify the result.
      const shots = process.env.SHOTS;
      if (shots) {
        const dir = shots + '/' + (touch ? 'touch' : 'desktop');
        await mkdir(dir, { recursive: true });
        await photographExhaust(page, dir, () => drag(attack));
      } else {
        await drag(attack);
      }
      await ok(c => piles.ExhaustPile.Cards.includes(c), attack);
      await settle();
      assert.ok(await val(({ attack, block }) => piles.ExhaustPile.Cards.includes(attack) && me.Creature.Block === block + 3, { attack, block }));
      log('played exhaust and gained block');
      const ethereal = await add('Apparition'), retained = await add('Snakebite');
      await end();
      assert.ok(await val(({ ethereal, retained }) => piles.ExhaustPile.Cards.includes(ethereal) && piles.Hand.Cards.includes(retained), { ethereal, retained }));
      await drag(retained);
      await ok(c => !piles.Hand.Cards.includes(c), retained);
      await settle();
      log('ethereal + retained and replayed');
      // Stock a specific first enemy with its normal on-death split.
      await val(() => { const e = combat.Enemies[0]; e.LoseBlockInternal(e.Block); e.SetCurrentHpInternal(1); });
      await play('StrikeIronclad');
      await ok(() => ['SNEAKY_GREMLIN', 'FAT_GREMLIN'].every(id => combat.HittableEnemies.some(c => c.Monster.Id.Entry === id)) &&
        document.querySelectorAll('.creature[data-side=enemy]:not(.removing):not(.dead) .intent-sprite').length >= 2);
      log('split and new intents');
      await potions();
      await winQueued();
    }
    async function silent() {
      // Discarding Tactician with Prepared plays its Sly effect.
      await roomFor(4);
      const reward = await add('Tactician'), prepared = await add('Prepared');
      const energy = await val(() => piles.Energy);
      await drag(prepared);
      await page.locator('.combat .select-backstop').waitFor();
      await pick(reward);
      await ok(({ energy, c }) => piles.Energy > energy && piles.DiscardPile.Cards.includes(c), { energy, c: reward });
      await settle();
      log('discard triggered energy');
      await roomFor(3);
      const dance = await play('BladeDance');
      const shivs = await page.evaluateHandle(() => piles.Hand.Cards.filter(c => c instanceof G.Shiv));
      assert.equal(await shivs.evaluate(a => a.length), 3);
      const shiv = await shivs.evaluateHandle(a => a[0]);
      const hp = await val(() => combat.Enemies.reduce((sum, c) => sum + c.CurrentHp, 0));
      await drag(shiv);
      await ok(({ c, hp }) => piles.ExhaustPile.Cards.includes(c) && combat.Enemies.reduce((s, e) => s + e.CurrentHp, 0) < hp, { c: shiv, hp });
      await settle();
      assert.ok(await val(c => piles.ExhaustPile.Cards.includes(c), dance));
      log('generated and played a Shiv');
      await roomFor(3);
      const draw = await add('Soul');
      await val(async () => { while (piles.Hand.Cards.length < G.CardPile.MaxCardsInHand) await addFixture('DefendSilent'); });
      const top = await page.evaluateHandle(() => piles.DrawPile.Cards.slice(0, 2));
      assert.equal(await top.evaluate(a => a.length), 2);
      await drag(draw);
      await settle();
      await ok(top => piles.Hand.Cards.includes(top[0]) && piles.DrawPile.Cards.includes(top[1]), top);
      log('draw stopped at hand limit');
      await roomFor(8);
      const fullDance = await add('BladeDance');
      await add('DefendSilent');
      const originals = await page.evaluateHandle(() => [...piles.Hand.Cards, ...piles.DiscardPile.Cards]);
      await drag(fullDance);
      await ok(old => piles.Hand.Cards.length === G.CardPile.MaxCardsInHand &&
        piles.Hand.Cards.filter(c => c instanceof G.Shiv && !old.includes(c)).length === 1 &&
        piles.DiscardPile.Cards.filter(c => c instanceof G.Shiv && !old.includes(c)).length === 2, originals);
      await settle(); log('overflowing generated cards reached discard');
    }
    async function defect() {
      const count = await val(() => piles.OrbQueue.Capacity);
      await play('Capacitor');
      await ok(n => piles.OrbQueue.Capacity > n && document.querySelectorAll('.orb-node').length === piles.OrbQueue.Capacity, count);
      const old = await val(() => piles.OrbQueue.Orbs.length);
      await play('Zap');
      await ok(n => piles.OrbQueue.Orbs.length === n + 1 && document.querySelectorAll('.orb-passive').length === n + 1, old);
      const strength = await val(() => Number(piles.OrbQueue.Orbs[0].PassiveVal));
      await play('Defragment');
      await ok(n => Number(piles.OrbQueue.Orbs[0].PassiveVal) > n && [...document.querySelectorAll('.orb-passive')].every(e => Number(e.textContent) === Number(piles.OrbQueue.Orbs[0].PassiveVal)), strength);
      const first = await page.evaluateHandle(() => piles.OrbQueue.Orbs[0]);
      const hp = await val(() => combat.Enemies.reduce((s, c) => s + c.CurrentHp, 0));
      await play('Dualcast');
      await ok(({ first, hp }) => !piles.OrbQueue.Orbs.includes(first) && combat.Enemies.reduce((s, c) => s + c.CurrentHp, 0) < hp &&
        document.querySelectorAll('.orb-outline').length === piles.OrbQueue.Capacity - piles.OrbQueue.Orbs.length, { first, hp });
      log('orb channel, capacity, focus refresh, evoke');
      await end();
      await ok(() => combat.HittableEnemies.filter(c => c.Monster instanceof G.ToughEgg).length === 3 &&
        [...combat.HittableEnemies].every(c => ui.room.GetCreatureNode(c)?.overlay?.querySelector('.intent-sprite')));
      const egg = await page.evaluateHandle(() => combat.HittableEnemies.find(e => e.Monster instanceof G.ToughEgg));
      const eggHp = await egg.evaluate(e => e.CurrentHp);
      await play('StrikeDefect', egg);
      await ok(({ e, h }) => e.CurrentHp < h, { e: egg, h: eggHp });
      log('summoned eggs show intents and can be targeted');
      await roomFor(4);
      await val(() => G.PlayerCmd.GainEnergy(12, me));
      await play('Rainbow');
      await play('Fusion');
      await play('Glasswork');
      const kinds = await val(() => Array.from(piles.OrbQueue.Orbs, orb => orb.Id.Entry));
      assert.deepEqual(kinds, ['LIGHTNING_ORB', 'FROST_ORB', 'DARK_ORB', 'PLASMA_ORB', 'GLASS_ORB']);
      for (const kind of kinds) {
        const front = await page.evaluateHandle(() => piles.OrbQueue.Orbs[0]);
        const before = await val(() => ({
          energy: piles.Energy, block: me.Creature.Block,
          enemyHealth: combat.Enemies.reduce((sum, e) => sum + e.CurrentHp + e.Block, 0),
        }));
        await play('Dualcast');
        await ok(orb => !piles.OrbQueue.Orbs.includes(orb) &&
          document.querySelectorAll('.orb-outline').length === piles.OrbQueue.Capacity - piles.OrbQueue.Orbs.length, front);
        if (kind === 'FROST_ORB') assert.ok(await val(() => me.Creature.Block) > before.block);
        if (kind === 'PLASMA_ORB') assert.ok(await val(() => piles.Energy) > before.energy);
        if (['LIGHTNING_ORB', 'DARK_ORB', 'GLASS_ORB'].includes(kind))
          assert.ok(await val(() => combat.Enemies.reduce((sum, e) => sum + e.CurrentHp + e.Block, 0)) < before.enemyHealth);
      }
      log('overflow evoked the front orb; five different orb types evoked in order');

      await roomFor(4);
      await val(() => G.PlayerCmd.GainEnergy(6, me));
      const hand = await val(() => piles.Hand.Cards.length);
      const focus = await val(() => me.Creature.GetPowerAmount(G.FocusPower));
      for (const name of ['SweepingBeam', 'Hyperbeam']) {
        const targets = await page.evaluateHandle(() => combat.HittableEnemies.map(enemy =>
          ({ enemy, health: enemy.CurrentHp + enemy.Block })));
        const card = await play(name);
        assert(await val(list => list.length > 0 && list.every(({ enemy, health }) =>
          enemy.CurrentHp + enemy.Block < health), targets), name + ' damaged every target');
        assert(await val(c => piles.DiscardPile.Cards.includes(c), card));
        if (name === 'SweepingBeam') assert.equal(await val(() => piles.Hand.Cards.length), hand + 1);
      }
      assert.equal(await val(() => me.Creature.GetPowerAmount(G.FocusPower)), focus - 3);
      const block = await val(() => me.Creature.Block);
      await play('DefendDefect');
      assert(await val(() => me.Creature.Block) > block);
      log('both beams damaged their targets and reached discard; the next Defend resolved');
    }
    async function regent() {
      const stars = await val(() => piles.Stars);
      await play('SolarStrike');
      await ok(n => piles.Stars > n && Number(document.querySelector('.star-label').textContent) === piles.Stars, stars);
      const earned = await val(() => piles.Stars);
      await play('AstralPulse');
      await ok(n => piles.Stars === n - 3 && Number(document.querySelector('.star-label').textContent) === piles.Stars, earned);
      await roomFor(4);
      const oldCard = await add('DefendRegent'), changer = await add('Begone');
      await drag(changer);
      await page.locator('.combat .select-backstop').waitFor();
      await pick(oldCard);
      await ok(c => !piles.Hand.Cards.includes(c) && piles.Hand.Cards.some(x => x instanceof G.MinionStrike), oldCard);
      await settle();
      const token = await page.evaluateHandle(() => piles.Hand.Cards.find(x => x instanceof G.MinionStrike));
      await drag(token);
      await ok(c => !piles.Hand.Cards.includes(c), token);
      await settle(); log('star counter and transformed card replayed');
      await roomFor(2);
      await play('Bulwark');
      const blade = await page.evaluateHandle(() => piles.Hand.Cards.find(c => c instanceof G.SovereignBlade));
      await page.locator('.blade-hitbox').waitFor({state:'attached'});
      const hp = await val(() => combat.Enemies[0].CurrentHp);
      await drag(blade);
      await ok(n => combat.Enemies[0].CurrentHp < n, hp);
      await settle();
      const boss = await page.evaluateHandle(() => combat.Enemies[0]);
      await boss.evaluate(e => { e.LoseBlockInternal(e.Block); e.SetCurrentHpInternal(1); });
      await play('StrikeRegent');
      await ok(e => e.IsDead && !combat.HittableEnemies.includes(e), boss);
      await end();
      await ok(e => e.IsAlive && combat.HittableEnemies.includes(e) && document.querySelector('.creature[data-side=enemy]:not(.dead) .intent-sprite'), boss);
      const before = await boss.evaluate(e => e.CurrentHp);
      await play('StrikeRegent');
      await ok(({ e, before }) => e.CurrentHp < before, { e: boss, before });
      log('boss revived, showed next intent, took another hit');
      await roomFor(4);
      const top = await page.evaluateHandle(async () => {
        while (piles.DrawPile.Cards.length < 3) await addFixture('StrikeRegent', G.PileType.Draw);
        return piles.DrawPile.Cards.slice(0, 2);
      });
      const charge = await add('Charge');
      await drag(charge);
      const grid = page.locator('.grid-screen');
      await grid.locator('.gh-card').first().waitFor();
      const indices = await top.evaluate(cards => cards.map(c => ui.overlays.at(-1).cards.indexOf(c)));
      assert.ok(indices.every(i => i >= 0));
      for (const i of indices) await act(grid.locator('.gh-card').nth(i));
      if (await grid.locator('.confirm-btn.shown').count()) await act(grid.locator('.confirm-btn.shown'));
      await ok(top => top.every(c => !piles.DrawPile.Cards.includes(c)) &&
        piles.DrawPile.Cards.slice(0, 2).every(c => c instanceof G.MinionDiveBomb), top);
      await settle();
      const bomb = await page.evaluateHandle(() => piles.DrawPile.Cards[0]);
      await play('Soul');
      await ok(c => piles.Hand.Cards.includes(c), bomb);
      await drag(bomb);
      await ok(c => piles.ExhaustPile.Cards.includes(c), bomb);
      await settle();
      log('selected two draw-pile transforms, drew and played the resulting instance');
    }
    async function necrobinder() {
      await play('Bodyguard');
      const osty = await page.evaluateHandle(() => me.Osty);
      assert.ok(await osty.evaluate(o => o.IsAlive && ui.room.GetCreatureNode(o).overlay.querySelector('.cr-hitbox').getBoundingClientRect().width > 0));
      await osty.evaluate(o => { o.SetCurrentHpInternal(1); me.Creature.LoseBlockInternal(me.Creature.Block); });
      const ownerHp = await val(() => me.Creature.CurrentHp);
      const intent = await page.locator('.creature[data-side=enemy] .intent-label').first().innerText();
      const values = intent.match(/\d+/g)?.map(Number);
      assert.ok(values?.length, 'The attacking enemy must show its damage');
      const [damage, hits = 1] = values;
      await end();
      await ok(o => o.IsDead && getComputedStyle(ui.room.GetCreatureNode(o).overlay.querySelector('.cr-hitbox')).pointerEvents === 'none', osty);
      assert.ok(await val(o => [...G.CombatManager.Instance.History.Entries].some(hit =>
        hit instanceof G.DamageReceivedEntry && hit.Receiver === o && hit.Dealer?.IsEnemy && hit.Result.OriginalTarget === me.Creature && hit.Result.UnblockedDamage === 1), osty));
      assert.equal(await val(() => me.Creature.CurrentHp), ownerHp - damage * hits + 1);
      await play('Bodyguard');
      await ok(o => o === me.Osty && o.IsAlive && getComputedStyle(ui.room.GetCreatureNode(o).overlay.querySelector('.cr-hitbox')).pointerEvents !== 'none', osty);
      const hp = await osty.evaluate(o => o.CurrentHp);
      await play('Bodyguard');
      await ok(({ o, hp }) => o.CurrentHp > hp && document.querySelectorAll('.creature[data-side=ally]:not(.dead)').length === 2, { o: osty, hp });
      log('Osty summoned, intercepted, revived with live hitbox');
    }
    async function fool() {
      await play('QuickShot');
      await ok(() => combat.Enemies.some(e => G.ArrowCmd.CreatureIsImpaledByPlayersArrow(e, me)) && document.querySelector('.fool-arrow-slot[data-available=false]'));
      const impaled = await page.evaluateHandle(() => combat.Enemies.find(e => G.ArrowCmd.CreatureIsImpaledByPlayersArrow(e, me)));
      await play('Recall', impaled);
      await ok(() => !combat.Enemies.some(e => G.ArrowCmd.CreatureIsImpaledByPlayersArrow(e, me)) && document.querySelector('.fool-arrow-slot[data-available=true]'));
      for (const [name, tag] of [['KiRest', 'Ki'], ['ChoFirm', 'Cho'], ['WahTouch', 'Wah']]) {
        await play(name);
        await ok(tag => G.MelodyCmd.PlayedThisTurn(me, G.CardTag[tag]) && document.querySelector('.fool-melody-art[data-melody=' + tag + ']'), tag);
      }
      await end();
      assert.equal(await page.locator('.fool-melody-art').count(), 0);
      log('arrow shot, recovered, three melodies and next-turn reset');
    }

    async function potions() {
      const bottles = await page.evaluateHandle(async () => {
        const list = [];
        for (let i = 0; i < 2; i++) {
          const p = G.ModelDb.Potion(G.FirePotion).ToMutable();
          await G.PotionCmd.TryToProcure$3(p, me, -1);
          list.push(p);
        }
        return list;
      });
      const index = i => bottles.evaluate((ps, i) => me.PotionSlots.indexOf(ps[i]), i);
      let slot = await index(0);
      assert.ok(slot >= 0);
      await act(page.locator('.tb-potion').nth(slot));
      await tap('.potion-popup-btn:not(.disabled)');
      await page.locator('.targeting-arrow').waitFor();
      const area = await page.locator('.stage-host').boundingBox();
      const empty = [area.x + area.width / 2, area.y + area.height / 4];
      if (touch) await page.touchscreen.tap(...empty); else await page.mouse.click(...empty, { button: 'right' });
      await page.locator('.targeting-arrow').waitFor({ state: 'hidden' });
      assert.equal(await index(0), slot);
      await act(page.locator('.tb-potion').nth(slot));
      await tap('.potion-popup-btn:not(.disabled)');
      await page.locator('.targeting-arrow').waitFor();
      const target = await page.evaluateHandle(() => combat.HittableEnemies[0]);
      const point = await target.evaluate(e => { const r = ui.room.GetCreatureNode(e).overlay.querySelector('.cr-hitbox').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      const before = await target.evaluate(e => e.CurrentHp + e.Block);
      if (touch) await page.touchscreen.tap(...point); else await page.mouse.click(...point);
      await ok(({ e, h }) => e.CurrentHp + e.Block < h, { e: target, h: before });
      assert.equal(await index(0), -1);
      slot = await index(1);
      assert.ok(slot >= 0);
      await act(page.locator('.tb-potion').nth(slot));
      const hp = await val(() => combat.Enemies.map(e => e.CurrentHp));
      await act(page.locator('.potion-popup-btn').last());
      await ok(ps => !me.PotionSlots.includes(ps[1]), bottles);
      assert.deepEqual(await val(() => combat.Enemies.map(e => e.CurrentHp)), hp);
      log('targeted potion hit selected enemy, discarded another');
    }
    async function winQueued() {
      await roomFor(4);
      const last = await add('Thunderclap'), extra = await add('DefendIronclad');
      await val(() => G.PlayerCmd.GainEnergy(2, me));
      await val(() => { for (const e of combat.HittableEnemies) { e.LoseBlockInternal(e.Block); e.SetCurrentHpInternal(1); } G.RunManager.Instance.ActionExecutor.Pause(); });
      const startingEnergy = await val(() => piles.Energy);
      try { await drag(last); await drag(extra); } finally { await val(() => G.RunManager.Instance.ActionExecutor.Unpause()); }
      await page.locator('.rewards-screen .proceed-btn.shown').waitFor();
      assert.equal(await val(() => piles.Energy), startingEnergy - 1);
      // The room remains behind rewards and the map. Observe the playing field itself:
      // hand cards slide beyond it; the resolving and cancelled cards disappear or fade out.
      const waitForClearField = () => ok(() => {
        const field = document.querySelector('.combat');
        if (!field) return true;
        const bounds = field.getBoundingClientRect();
        return [...field.querySelectorAll('.card-node .card')].every(card => {
          const r = card.getBoundingClientRect();
          if (!r.width || !r.height || r.bottom <= bounds.top || r.top >= bounds.bottom ||
            r.right <= bounds.left || r.left >= bounds.right) return true;
          for (let el = card; el && el !== field.parentElement; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (Number(style.opacity) < .01 || style.visibility === 'hidden') return true;
          }
          return false;
        });
      });
      await waitForClearField();
      await tap('.rewards-screen .proceed-btn.shown');
      await page.locator('.map-screen .mp.travelable').first().waitFor();
      await waitForClearField();
      log('last enemy killed with another card queued, rewards and map usable');
    }
  } catch (e) {
    const state = await page.evaluate(() => ({
      screen: ui.screen,
      encounter: window.combat?.Encounter.Id.Entry,
      energy: window.piles?.Energy,
      hand: window.piles?.Hand.Cards.map(c => c.Id.Entry),
      overlay: ui.overlays.at(-1)?.kind,
      played: window.playedCard?.Id.Entry,
      faces: [...document.querySelectorAll('.combat .card-node')].map(node => ({
        title: node.querySelector('.card-title')?.textContent,
        opacity: node.style.opacity,
        top: Math.round(node.querySelector('.card').getBoundingClientRect().top),
      })),
    })).catch(() => null);
    console.error('Failure', character, touch ? 'touch' : 'mouse', errors, state);
    throw e;
  } finally { await page.context().close(); }
}
try {
  for (const device of process.env.DEVICE ? [process.env.DEVICE] : ['mouse', 'touch'])
    for (const c of process.env.CHARACTERS?.split(',') ?? characters) {
      try { await battle(c, device === 'touch'); } catch (error) { console.error(error); process.exitCode = 1; }
    }
} finally { await browser.close(); }
