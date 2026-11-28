// Desktop and touchscreen playthroughs for the v0.114 mode UI. CHROME=<path> [URL=<server>] node tools/e2e/mobile-modes.mjs <outDir>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import { advanceBlitzFight, playHandCard } from './pile-input.mjs';

const out = process.argv[2] ?? '_work/shots/stage2';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const url = process.env.URL ?? 'http://127.0.0.1:47173/';
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const desktop = { width: 1920, height: 1080 };
const click = (page, target) => target[page.viewportSize().width === 1920 ? 'click' : 'tap']();
const tap = (page, selector) => click(page, page.locator(selector).first());

async function rotate(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(turn => document.documentElement.style.getPropertyValue('--turn') === turn,
    viewport.height > viewport.width ? '90deg' : '0deg');
}
async function shot(page, dir, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(850);
  if (name.endsWith('-info')) await page.locator('.mode-disclaimer').evaluate(async el => {
    await Promise.all(el.getAnimations({subtree:true}).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
  });
  await page.screenshot({ path: `${dir}/${name}.png` });
  if (dir.endsWith('/phone') && page.viewportSize().width === landscape.width && name !== 'blitz-shop-choice') {
    await rotate(page, portrait);
    fs.mkdirSync(out + '/phone-portrait', {recursive:true});
    await page.screenshot({path:`${out}/phone-portrait/${name}.png`});
    await rotate(page, landscape);
  }
}
const waitForImages = (page, selector, count) => page.waitForFunction(({ selector, count }) => {
  const images = [...document.querySelectorAll(selector)];
  return images.length === count && images.every(img => img.complete && img.naturalWidth > 0);
}, { selector, count });

async function openMenu(page) {
  await page.goto(`${url}?seed=CONTINUE1&tutorials=off&lang=zhs`);
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
  if (await page.locator('.ea-proceed').waitFor({ timeout: 2000 }).then(() => true, () => false)) await tap(page, '.ea-proceed');
}

async function openRun(page, mode, dir) {
  await openMenu(page);
  await tap(page, '.mm-single_player');
  if (mode === 'standard') {
    assert.equal(await page.locator('.sp-mode:enabled').count(), 3);
    await shot(page, dir, 'singleplayer');
  }
  await tap(page, `.sp-mode[data-mode=${mode}]`);
  await page.locator('.charselect .chs-btn.selected').waitFor();
  if (mode !== 'standard') {
    if (!await page.locator('.mode-disclaimer').count()) await tap(page,'.mode-info-button');
    await shot(page, dir, mode + '-info');
    await tap(page, '.mode-info-confirm');
    await page.locator('.mode-disclaimer').waitFor({state:'detached'});
    await tap(page, '.mode-info-button');
    await tap(page, '.mode-info-confirm');
    await page.locator('.mode-disclaimer').waitFor({state:'detached'});
  }
  if (mode === 'dread') {
    await tap(page, '.dread-rotation');
    assert.equal(await page.locator('.dread-rotation').getAttribute('aria-checked'), 'true');
  }
  // Back returns to the portrait menu. Re-entering a confirmed mode opens its selector directly.
  await tap(page, '.charselect .back-btn.shown');
  await tap(page, `.sp-mode[data-mode=${mode}]`);
  await page.locator('.charselect .chs-btn.selected').waitFor();
  assert.equal(await page.locator('.mode-disclaimer').count(),0);
  if (mode === 'dread' && await page.locator('.dread-rotation').getAttribute('aria-checked') !== 'true') await tap(page,'.dread-rotation');
  await shot(page, dir, mode + '-select');
  if (mode === 'standard') await tap(page, '.chs-buttons > :nth-child(6)');
  await tap(page, '.charselect .confirm-btn.shown');
  await page.waitForFunction(() => ui.screen === 'run' && ui.room);
  const touch = await page.context().newCDPSession(page);
  for (let i = 0; i < 32; i++) {
    const next = await page.evaluate(() => {
      if (ui.mapOpen || ui.room?.kind === 'combat') return 'ready';
      if (G.RunManager.Instance.IsChangingRooms) return null;
      const q = selector => document.querySelector(selector);
      const top = ui.overlays.at(-1);
      let target = q('.ftue-confirm') ?? q('.cr-arrow.right');
      if (!target && top?.kind === 'grid') {
        const index = top.cards.findIndex(card => !top.selected.includes(card));
        target = q('.grid-preview .confirm-btn.shown') ?? q('.grid-screen > .confirm-btn.shown') ??
          document.querySelectorAll('.card-grid .gh-card')[index];
      }
      target ??= q('.choose-card-screen .gh-card') ?? q('.card-reward-screen .gh-card') ?? q('.reward-btn') ?? q('.proceed-btn.shown');
      if (!target && ui.room?.kind === 'event' && !ui.room.disabled) {
        target = q('.anc-hitbox') ?? q('.event .proceed:not([disabled])') ??
          document.querySelectorAll('.event-option')[ui.room.options.findIndex(option => !option.IsLocked)];
      }
      const option = [...document.querySelectorAll('.event-option')].indexOf(target);
      const leaving = ui.room?.kind === 'event' && (target?.matches('.event .proceed') || ui.room.options?.[option]?.IsProceed);
      const floor = G.RunManager.Instance.State.ActFloor;
      const r = target?.getBoundingClientRect();
      if (!r) return null;
      for (const [hx, hy] of [[.5, .5], [.75, .5], [.25, .5], [.5, .75], [.5, .25]]) {
        const x = r.left + r.width * hx, y = r.top + r.height * hy;
        if (target.contains(document.elementFromPoint(x, y))) return { x, y, leaving, floor };
        if (innerHeight > innerWidth && target.contains(document.elementFromPoint(innerWidth - y, x))) {
          return { x: innerWidth - y, y: x, leaving, floor };
        }
      }
      return null;
    });
    if (next === 'ready') break;
    if (next) {
      if (page.viewportSize().width === 1920) await page.mouse.click(next.x, next.y);
      else { await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{x:next.x, y:next.y}] });
      await page.waitForTimeout(65);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
      if (next.leaving) await page.waitForFunction(floor => ui.mapOpen || ui.room?.kind === 'combat' || G.RunManager.Instance.State.ActFloor > floor, next.floor);
    }
    await page.waitForTimeout(400);
  }
  await touch.detach();
  if (mode !== 'blitz') {
    const node = await page.waitForFunction(() => {
      for (const el of document.querySelectorAll('.map-screen .mp.travelable')) {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (el.contains(document.elementFromPoint(x, y))) return { x, y };
        if (innerHeight > innerWidth && el.contains(document.elementFromPoint(innerWidth - y, x))) {
          return { x: innerWidth - y, y: x };
        }
      }
      return null;
    }).then(handle => handle.jsonValue());
    if (page.viewportSize().width === 1920) await page.mouse.click(node.x, node.y);
    else await page.touchscreen.tap(node.x, node.y);
  }
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
}

const state = page => page.evaluate(() => {
  const run = G.RunManager.Instance.State, player = run?.Players[0];
  return { mode: G.GameMode[run?.GameMode]?.toLowerCase(), character: player?.Character.Id.Entry,
    floor: run?.TotalFloor, hp: player?.Creature.CurrentHp, rotating: player?.ExtraFields.IsPlayingRotatingCharacter };
});

async function resume(page) {
  const before = await state(page);
  const hp = await page.evaluate(() => G.SaveManager.Instance.LoadRunSave().SaveData?.Players?.[0]?.CurrentHp);
  assert.ok(hp > 0);
  await tap(page, '.tb-settings');
  await click(page, page.locator('.pause-menu .pause-btn').last());
  await page.waitForFunction(() => ui.screen === 'menu');
  await page.reload();
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await tap(page, '.mm-continue');
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor({ timeout: 60000 });
  assert.deepEqual(await state(page), { ...before, hp });
}

async function check(device, mode) {
  const phone = device === 'phone';
  const dir = out + '/' + device;
  fs.mkdirSync(dir, {recursive:true});
  const page = await browser.newPage({ viewport: phone ? landscape : desktop, deviceScaleFactor:1, hasTouch:phone, isMobile:phone });
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e); });
  page.on('console', msg => { if (msg.type() === 'error' && !msg.text().includes('TaskCanceledException')) errors.push(msg.text()); });
  try {
    await openRun(page, mode, dir);
    assert.equal((await state(page)).mode, mode);
    await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState().Players[0].PlayerCombatState.Energy > 0 && !document.querySelector('.combat-banner'));
    if (mode === 'standard') {
      assert.equal((await state(page)).character, 'FOOL');
      await waitForImages(page, '.fool-bow', 1);
      await waitForImages(page, '.fool-arrow-fill', 1);
      await waitForImages(page, '.fool-arrow-outline', 1);
      if (phone) {
        await page.setViewportSize(portrait);
        await shot(page, dir, 'fool-portrait');
        await page.setViewportSize(landscape);
      }
      const round = () => page.evaluate(() => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber);
      const before = await round();
      const energy = await page.evaluate(() => {
        const me = G.RunManager.Instance.State.Players[0];
        const hand = [...me.PlayerCombatState.Hand.Cards];
        window.playedCard = hand.find(c => c.Id.Entry === 'DEFEND_FOOL') ?? hand.find(c => c.Id.Entry === 'STRIKE_FOOL');
        return me.PlayerCombatState.Energy;
      });
      const target = await page.evaluate(() => window.playedCard.TargetType === G.TargetType.AnyEnemy);
      const cdp = phone ? await page.context().newCDPSession(page) : null;
      try { await playHandCard(page,{attack:target,cdp}); } finally { await cdp?.detach(); }
      await page.waitForFunction(before => G.RunManager.Instance.State.Players[0].PlayerCombatState.Energy < before, energy);
      // Freeze a frame of the actual refill animation. Headless screenshots can take longer than the flash.
      const flash = page.waitForFunction(() => {
        const animations = [...document.querySelectorAll('.orb-burst')].flatMap(el => el.getAnimations());
        if (!animations.length) return false;
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = Number(animation.effect.getTiming().duration) / 3;
        }
        return true;
      });
      await Promise.all([flash, tap(page, '.end-turn-btn.shown:not(.disabled)')]);
      await page.screenshot({path:dir+'/fool-energy.png'});
      await page.evaluate(() => document.querySelectorAll('.orb-burst').forEach(el => el.getAnimations().forEach(a => a.play())));
      await page.waitForFunction(n => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber > n, before);
      await page.waitForFunction(() => G.CombatManager.Instance.DebugOnlyGetState().CurrentSide === G.CombatSide.Player);
    } else if (mode === 'dread') {
      assert.equal((await state(page)).rotating, true);
      await waitForImages(page, '.tb-mode-icon', 1);
      await tap(page, '.tb-asc');
      const tip = page.locator('.hover-tip-body').first();
      await tip.waitFor();
      const rules = await page.evaluate(() => [1,2,3,4].map(n => new G.LocString().$ctor_LocString('ascension','DREAD_RULE_0'+n).GetFormattedText().replace(/\[\/?[a-z]+\]/gi,'')));
      for (const rule of rules) assert.ok((await tip.innerText()).includes(rule));
      await shot(page, dir, 'dread-tip');
      if (phone) {
        await rotate(page, portrait);
        await tap(page, '.tb-asc');
        await tip.waitFor();
      }
    } else {
      await shot(page, dir, 'blitz-route');
      const current = () => page.locator('.blitz-point').evaluateAll(nodes => nodes.findIndex(n => n.getAttribute('aria-current') === 'step'));
      const start = await current();
      assert.equal(start, 1, 'the first fight follows the Ancient on this route');
      await advanceBlitzFight(page, phone);
      await page.waitForFunction(() => G.RunManager.Instance.State.ActFloor === 3 && !!document.querySelector('.end-turn-btn.shown:not(.disabled)'));
      assert.equal(await current(), start+1);
      await advanceBlitzFight(page, phone);
      await page.locator('.shop[data-kind=blitz-shop] .merchant-btn').waitFor();
      await shot(page, dir, 'blitz-shop');
      await tap(page, '.merchant-btn');
      await page.locator('.shop-inv.open').waitFor();
      await waitForImages(page, '.blitz-token:not(.shadow)', 6);
      await shot(page, dir, 'blitz-shop-rug');
      const initial = await page.locator('.blitz-selection-text').innerText();
      const first = page.locator('.blitz-entry[data-stocked=true] .shop-hit').first();
      const restingWidth = (await first.boundingBox()).width;
      if (phone) {
        const cdp = await page.context().newCDPSession(page);
        const r = await first.boundingBox();
        await cdp.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:r.x+r.width/2,y:r.y+r.height/2}] });
        await page.waitForFunction(width => document.querySelector('.blitz-entry[data-stocked=true] .shop-hit').getBoundingClientRect().width > width, restingWidth);
        await shot(page,dir,'blitz-shop-choice');
        await cdp.send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
        await cdp.detach();
      } else {
        await first.hover();
        await page.waitForFunction(width => document.querySelector('.blitz-entry[data-stocked=true] .shop-hit').getBoundingClientRect().width > width, restingWidth);
        await shot(page,dir,'blitz-shop-choice');
        await first.click();
      }
      await tap(page, '.rewards-screen .reward-btn');
      await page.locator('.blitz-entry[data-used=true]').first().waitFor({state:'attached'});
      assert.equal(await page.locator('.blitz-entry[data-used=true]').count(),1);
      assert.notEqual(await page.locator('.blitz-selection-text').innerText(),initial);
      if (phone) await rotate(page, landscape);
      await tap(page,'.shop .back-btn.shown');
      {
        // The remaining stock and choice count survive closing and reopening the rug.
        await tap(page,'.merchant-btn');
        for (const number of [6,5]) {
          const used = await page.locator('.blitz-entry[data-used=true]').count();
          await page.locator('.blitz-entry').nth(number-1).locator('.shop-hit')[phone ? 'tap' : 'click']();
          for (let i = 0; i < 12; i++) {
            if (await page.locator('.blitz-entry[data-used=true]').count() > used) break;
            const choices = ['.grid-preview .confirm-btn.shown', '.grid-screen > .confirm-btn.shown',
              '.rewards-screen .reward-btn', '.card-reward-screen .gh-card', '.card-grid .gh-card'];
            for (const selector of choices) {
              const action = page.locator(selector).first();
              if (await action.isVisible()) { await action[phone ? 'tap' : 'click'](); break; }
            }
            await page.waitForTimeout(200);
          }
          await page.waitForFunction(n => document.querySelectorAll('.blitz-entry[data-used=true]').length > n, used);
        }
        assert.equal(await page.locator('.blitz-entry[data-stocked=true] .shop-hit').count(),0);
        await tap(page,'.shop .back-btn.shown');
        await page.waitForTimeout(1200);
        await shot(page,dir,'blitz-shop-complete');
      }
      await tap(page,'.shop .proceed-btn.shown.pulse');
      await page.waitForFunction(() => G.RunManager.Instance.State.ActFloor === 5 && !!document.querySelector('.end-turn-btn.shown:not(.disabled)'));
    }
    await resume(page);
    assert.deepEqual(errors, []);
    console.log('OK', device, mode);
  } catch(error) {
    console.error(device, mode, error, errors);
    await page.screenshot({path:`${dir}/${mode}-fail.png`}).catch(() => {});
    process.exitCode = 1;
  } finally { await page.close(); }
}

// A returning player's profile can contain a rotation win or a reset awaiting display in the selector.
async function savedDreadStreak(device) {
  const phone = device === 'phone';
  const page = await browser.newPage({ viewport:phone ? landscape : desktop, hasTouch:phone, isMobile:phone });
  await openMenu(page);
  try {
    await page.evaluate(() => {
      const sm = G.SaveManager.Instance, p = sm.Progress;
      const rotation = G.ModelDb.GetId$_T1(G.RotatingCharacter), start = G.ModelDb.GetId$_T1(G.Ironclad);
      p.CurrentSingleplayerDreadStartingCharacterForRotation = start;
      p.GetOrCreateCharacterStats(rotation).CurrentSingleplayerDreadWinStreak = 1;
      p.PreferredDreadCharacter = rotation;
      p.PendingSingleplayerDreadWinStreakResult = Object.assign(G.PendingDreadWinStreakResult.$new(),
        {CharacterId:rotation, InitialRotatingCharacterBeforeReset:start, WinStreakBeforeReset:0, WinStreakIncrease:1});
      sm.MarkFtueAsComplete('dread_disclaimer');
      sm.SaveProgressFile();
    });
    await tap(page,'.mm-single_player');
    await tap(page,'.sp-mode[data-mode=dread]');
    await page.locator('.charselect .confirm-btn.shown').waitFor();
    const name = await page.evaluate(() => G.ModelDb.Character(G.Silent).ShortTitle.GetFormattedText());
    assert.ok((await page.locator('.dread-name').innerText()).includes(name));
    assert.equal(await page.locator('.dread-chain img').count(),1);
    assert.equal(await page.locator('.dread-rotation').count(),0);
    await tap(page,'.charselect .back-btn.shown');
    await page.evaluate(() => {
      const sm = G.SaveManager.Instance, p = sm.Progress;
      const rotation = G.ModelDb.GetId$_T1(G.RotatingCharacter);
      p.GetOrCreateCharacterStats(rotation).CurrentSingleplayerDreadWinStreak = 0;
      p.PendingSingleplayerDreadWinStreakResult = Object.assign(G.PendingDreadWinStreakResult.$new(),
        {CharacterId:rotation, InitialRotatingCharacterBeforeReset:p.CurrentSingleplayerDreadStartingCharacterForRotation,
          WinStreakBeforeReset:1, WasReset:true});
      sm.SaveProgressFile();
    });
    await tap(page,'.sp-mode[data-mode=dread]');
    await page.locator('.dread-rotation').waitFor();
    assert.equal(await page.locator('.dread-chain img').count(),0);
    assert.equal(await page.locator('.chs-btn.selected .chsb-rotation').count(),0);
    await tap(page,'.charselect .back-btn.shown');
    await tap(page,'.sp-mode[data-mode=dread]');
    assert.equal(await page.locator('.dread-chain img').count(),0);
    console.log('OK', device, 'saved Dread rotation and reset');
  } finally { await page.close(); }
}

try {
  for (const device of process.env.DEVICE ? [process.env.DEVICE] : ['desktop','phone'])
    for (const mode of process.env.MODE ? [process.env.MODE] : ['standard','blitz','dread']) {
      if (mode !== 'streak') await check(device,mode);
      if (['dread','streak'].includes(mode)) await savedDreadStreak(device);
    }
} finally { await browser.close(); }
