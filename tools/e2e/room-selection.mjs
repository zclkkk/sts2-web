// Stage a destination on the ordinary map. Enter, choose, quit and continue with player input.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startRun, toCharSelect, embark, finishStartingRoom } from './start.mjs';

const touch = process.env.TOUCH === '1';
const activate = touch ? 'tap' : 'click';
const shots = process.argv[2];
if (shots) await mkdir(shots, { recursive: true });

// Sample the rendered scene between the HUD and navigation. Room buttons can work on a blank backdrop.
async function checkRoomScene(page, scene, label) {
  const bounds = await page.locator(scene + ' .stage-host canvas').boundingBox();
  assert.ok(bounds, `${scene} has a visible canvas`);
  const clip = { x: bounds.x + bounds.width / 8, y: bounds.y + bounds.height / 4,
    width: bounds.width * 3 / 4, height: bounds.height / 2 };
  const deadline = Date.now() + 15000;
  let visible = false;
  do {
    const image = await page.screenshot({ clip });
    visible = await page.evaluate(async base64 => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + base64;
      await img.decode();
      const ctx = new OffscreenCanvas(32, 18).getContext('2d');
      ctx.drawImage(img, 0, 0, 32, 18);
      const pixels = ctx.getImageData(0, 0, 32, 18).data;
      let colored = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b] = pixels.subarray(i, i + 3);
        if (Math.max(r, g, b) - Math.min(r, g, b) > 12) colored++;
      }
      return colored > pixels.length / 4 / 5;
    }, image.toString('base64'));
    if (!visible) await page.waitForTimeout(250);
  } while (!visible && Date.now() < deadline);
  if (shots) await page.screenshot({ path: `${shots}/${label}.png` });
  assert.ok(visible, `${scene} should show its artwork behind the buttons`);
}

// Observe the painted particles beside the preview and again after the card itself vanishes.
function removalPaint(previewVisible) {
  const layer = document.querySelector('.global-cards');
  if (!layer || !!layer.querySelector('.card-node') !== previewVisible) return false;
  const ctx = new OffscreenCanvas(96, 54).getContext('2d');
  for (const canvas of layer.querySelectorAll('canvas.fx-slot')) {
    ctx.clearRect(0, 0, 96, 54);
    ctx.drawImage(canvas, 0, 0, 96, 54);
    const pixels = ctx.getImageData(0, 0, 96, 54).data;
    let red = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b, a] = pixels.subarray(i, i + 4);
      if (a > 30 && r > 40 && r > g * 1.5 && r > b * 1.5) red++;
    }
    if (red > 4) return true;
  }
  return false;
}

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const rooms = ['Shop', 'RestSite', 'Treasure'];
  if (process.env.ROOM) assert.ok(rooms.includes(process.env.ROOM), 'unknown ROOM');
  for (const room of process.env.ROOM ? [process.env.ROOM] : rooms) {
    const page = await browser.newPage({ hasTouch: touch, isMobile: touch,
      viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 } });
    page.setDefaultTimeout(60000);
    const click = selector => page.locator(selector).first()[activate]();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(new URL('?seed=STAGE4&tutorials=off&lang=eng', process.env.URL ?? 'http://127.0.0.1:47174').href);
    await page.waitForFunction(() => window.ui?.screen === 'menu');
    if (room === 'Shop') {
      // Precise Scissors asks for a deck choice. Leave the event in the middle of the offer.
      await toCharSelect(page, 'standard', touch);
      await embark(page, '1', touch);
      await page.locator('.vp-btn.yes')[activate]({ timeout: 1500 }).catch(() => {});
      const relicChoices = page.locator('.anc-options .eo-relic');
      await relicChoices.first().waitFor();
      const outlines = await relicChoices.evaluateAll(icons => icons.map(icon => {
        const outline = icon.querySelector('.eo-relic-outline');
        return outline && getComputedStyle(outline).backgroundImage;
      }));
      assert.ok(outlines.every(image => image && image !== 'none' && !image.includes('missing_power')),
        'Each offered relic should have a visible outline without the NOPE placeholder');
      await page.locator('.transition-rect').waitFor({state:'hidden'});
      while (await page.locator('.anc-hitbox').count()) {
        await page.locator('.anc-hitbox')[activate]({position:{x:40,y:100}});
      }
      await page.locator('.event-option').filter({has: page.getByText('Precise Scissors', {exact:true})})[activate]();
      await page.locator('.card-grid .gh-card').first().waitFor();
      const deck = () => [...G.RunManager.Instance.State.Players[0].Deck.Cards].map(c => c.Id.Entry);
      const initial = await page.evaluate(deck);
      await click('.tb-settings');
      await page.locator('.pause-menu .pause-btn').last()[activate]();
      await click('.mm-continue');
      await page.locator('.event-option').first().waitFor();
      assert.deepEqual(await page.evaluate(deck), initial);
      assert.equal(await page.locator('.card-grid').count(), 0);
      await finishStartingRoom(page, touch);
      console.log('Neow offered a fresh choice after the interrupted run resumed.');
    } else await startRun(page, { char: 1, touch });
    await page.evaluate(kind => {
      const run = G.RunManager.Instance.State;
      for (const point of run.Map.GetPointsInRow(run.CurrentMapCoord.row + 1)) point.PointType = G.MapPointType[kind];
      G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant;
    }, room);
    const destination = page.locator('.map-screen .mp-normal.travelable').first();
    await destination[activate]();
    await page.waitForFunction(() => !ui.mapOpen);
    const scene = { Shop: '.shop', RestSite: '.rest', Treasure: '.treasure' }[room];
    const ready = async () => {
      await page.locator(scene).waitFor();
      await page.locator('.transition-rect').waitFor({ state: 'hidden' });
    };
    await ready();
    await checkRoomScene(page, scene, room.toLowerCase() + '-entry');
    if (room === 'Shop') {
      await click('.merchant-btn');
      await page.locator('.shop-slot:has(.shop-removal) .shop-hit')[activate]({ trial: true });
      await page.waitForFunction(() => document.querySelector('.shop-rug-img')?.naturalWidth > 0);
      const cards = page.locator('.shop-card');
      const [left, right] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
      assert.ok(left.x + left.width < right.x, 'neighboring cards have a visible gap on the rug');
      if (!touch) {
        await page.locator('.shop-slot:has(.shop-card) .shop-hit').first().hover();
        await page.waitForFunction(width => document.querySelector('.shop-card').getBoundingClientRect().width > width, left.width);
        await page.mouse.move(0, page.viewportSize().height - 1);
      }
      if (shots) await page.screenshot({ path: `${shots}/shop-rug.png` });
    }
    const open = async () => {
      if (room === 'Shop') {
        if (!(await page.locator('.shop-inv .back-btn.shown').count())) await click('.merchant-btn');
        await click('.shop-slot:has(.shop-removal) .shop-hit');
      } else if (room === 'RestSite') await click('.rest-btn[aria-disabled=false]:has(img[src*="option_smith"])');
      else {
        // The room rolled its stock on entry. Stage Empty Cage before opening the chest so its real art and effect agree.
        await page.evaluate(() => { G.RunManager.Instance.TreasureRoomRelicSynchronizer.CurrentRelics[0] = G.ModelDb.Relic(G.EmptyCage); });
        await click('.chest-btn');
        await page.waitForFunction(() => ui.room.clickable && !ui.room.selectionOff);
        const icon = page.locator('.rh-relic').first();
        const [banner, art] = await Promise.all([page.locator('.treasure .common-banner').boundingBox(), icon.boundingBox()]);
        const center = banner.x + banner.width / 2;
        assert.ok(Math.abs(art.x + art.width / 2 - center) <= 1, 'the single relic is centred under the banner');
        if (shots) await page.screenshot({ path: `${shots}/treasure-offer.png` });
        if (touch) await page.touchscreen.tap(center, art.y + art.height / 2);
        else await page.mouse.click(center, art.y + art.height / 2);
      }
      await page.locator('.card-grid .gh-card').first().waitFor();
    };
    const state = () => {
      const p = G.RunManager.Instance.State.Players[0];
      return { gold: p.Gold, deck: [...p.Deck.Cards].map(c => [c.Id.Entry, c.CurrentUpgradeLevel]), relics: [...p.Relics].map(r => r.Id.Entry) };
    };
    const before = await page.evaluate(state);
    await open();
    if (room !== 'Treasure') {
      await click('.grid-screen > .back-btn.shown');
      await page.locator('.grid-screen').waitFor({ state: 'detached' });
      assert.deepEqual(await page.evaluate(state), before);
      await open();
    }
    await click('.card-grid .gh-card');
    await click('.tb-settings');
    await page.locator('.pause-menu .pause-btn').last()[activate]();
    await page.locator('.mm-continue').waitFor();
    await click('.mm-continue');
    await ready();
    assert.deepEqual(await page.evaluate(state), before);
    assert.equal(await page.locator('.grid-screen').count(), 0);
    await checkRoomScene(page, scene, room.toLowerCase() + '-continued');
    if (room === 'Treasure') {
      const relics = () => [...G.RunManager.Instance.State.Players[0].Relics].map(r => r.Id.Entry);
      await page.evaluate(() => { G.RunManager.Instance.TreasureRoomRelicSynchronizer.CurrentRelics[0] = G.ModelDb.Relic(G.Claws); });
      await click('.chest-btn');
      await page.waitForFunction(() => ui.room.clickable && !ui.room.selectionOff);
      await click('.relic-holder-t');
      await click('.grid-screen > .confirm-btn.shown');
      await click('.grid-preview .confirm-btn.shown');
      await page.waitForFunction(() => [...G.RunManager.Instance.State.Players[0].Relics].some(r => r.Id.Entry === 'CLAWS') && !document.querySelector('.grid-screen'));
      assert.deepEqual((await page.evaluate(state)).deck, before.deck);
      await click('.tb-settings');
      await page.locator('.pause-menu .pause-btn').last()[activate]();
      await click('.mm-continue');
      await ready();
      const inventory = await page.evaluate(relics);
      await click('.chest-btn');
      await click('.treasure .proceed-btn.shown');
      await page.locator('.map-screen .travelable').first().waitFor();
      assert.deepEqual(await page.evaluate(relics), inventory);
    } else {
      await open();
      await click('.card-grid .gh-card');
      if (room === 'Shop') await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Normal; });
      await click('.grid-preview .confirm-btn.shown');
      if (room === 'Shop') {
        await page.waitForFunction(removalPaint, true, { timeout: 5000 });
        if (shots) await page.screenshot({ path: `${shots}/remove-flash.png` });
        await page.waitForFunction(removalPaint, false, { timeout: 5000 });
        if (shots) await page.screenshot({ path: `${shots}/remove-erosion.png` });
        await click('.tb-settings');
        await page.locator('.pause-menu .pause-btn').nth(-2)[activate]();
        await click('.modal-slot .vp-btn.no');
        await page.locator('.pause-menu .pause-btn').first()[activate]();
        await page.waitForFunction(() => !document.querySelector('.global-cards .card-node, .global-cards .fx-slot'));
      }
      await page.waitForFunction(({ room, before }) => {
        const p = G.RunManager.Instance.State.Players[0];
        return room === 'Shop' ? p.Deck.Cards.length === before.deck.length - 1 && p.Gold < before.gold
          : [...p.Deck.Cards].some((card, i) => card.CurrentUpgradeLevel > before.deck[i][1]);
      }, {room, before});
      if (room === 'Shop') {
        await page.locator('.shop-inv .back-btn.shown').waitFor();
        await click('.shop-inv .back-btn.shown');
        await page.waitForFunction(() => document.querySelector('.shop-rug').getBoundingClientRect().bottom <=
          document.querySelector('.stage-root').getBoundingClientRect().top);
        await checkRoomScene(page, scene, 'shop-return');
        await click('.shop > .proceed-btn.shown');
        await page.locator('.map-screen .travelable').first().waitFor();
      }
    }
    assert.deepEqual(errors, []);
    console.log(room, 'returned to the room-entry save and completed a new choice.');
    await page.close();
  }
} finally { await browser.close(); }
