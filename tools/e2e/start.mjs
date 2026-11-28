// Shared run start for the browser tools: Singleplayer → (character n) → Confirm, answer the first-embark
// tutorials prompt, then take Neow's first offer (and what it asks for) until the map opens.
/** VIEW=<w>x<h> sizes the browser window (default 1600x900). */
export const viewport = (([width, height]) => ({ width, height }))((process.env.VIEW ?? '1600x900').split('x').map(Number));
/** ASPECT=<AspectRatioSetting: Auto, FourByThree, SixteenByTen, SixteenByNine, TwentyOneByNine> sets the aspect ratio setting once the menu is up. */
export const setAspect = (page) => page.evaluate((a) => {
  if (!a) return;
  window.G.SaveManager.Instance.SettingsSave.AspectRatioSetting = window.G.AspectRatioSetting[a];
  window.dispatchEvent(new Event('resize'));
}, process.env.ASPECT ?? '');
const activate = (page, selector, touch, options) => page.locator(selector)[touch ? 'tap' : 'click'](options);
export async function toCharSelect(page, mode = 'standard', touch = false) {
  // a fresh profile's first menu opens NEarlyAccessDisclaimer in the modal container
  if (await page.waitForSelector('.ea-proceed', { timeout: 1500 }).catch(() => null)) {
    await activate(page, '.ea-proceed', touch);
    await page.waitForSelector('.ea-panel', { state: 'detached' });
  }
  await activate(page, '.mm-single_player', touch);
  await activate(page, `.sp-mode[data-mode="${mode}"]`, touch);
  await page.locator('.charselect .chs-btn.selected').waitFor();
  if (await page.locator('.mode-disclaimer').count()) {
    await activate(page, '.mode-info-confirm', touch);
    await page.locator('.mode-disclaimer').waitFor({ state:'detached' });
  }
  await page.waitForSelector('.charselect .confirm-btn.shown');
}
export async function embark(page, char, touch = false) {
  if (char) { await activate(page, `.chs-buttons > :nth-child(${char})`, touch); await page.waitForTimeout(200); }
  await activate(page, '.charselect .confirm-btn.shown', touch);
}
export async function startRun(page, { char, mode, rotating = false, touch = false } = {}) {
  await toCharSelect(page, mode, touch);
  if (rotating) await activate(page, '.dread-rotation[aria-checked=false]', touch);
  await embark(page, char, touch);
  await activate(page, '.vp-btn.yes', touch, { timeout: 2000 }).catch(() => {}); // NAcceptTutorialsFtue
  await finishStartingRoom(page, touch);
}
export async function finishStartingRoom(page, touch = false) {
  await page.waitForFunction(() => window.ui?.screen === 'run' && window.ui.room, null, { timeout: 60000 });
  const ready = () => window.ui?.mapOpen || (window.G.RunManager.Instance.State?.GameMode === window.G.GameMode.Blitz && window.ui.room?.kind === 'combat');
  for (let i = 0; i < 40 && !(await page.evaluate(ready)); i++) {
    // buttons take clicks; the overlay screens (card grids, choices, rewards) take the mouse like NButtons
    const at = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const click = q('.ftue-confirm') ?? q('.cr-arrow.right');
      const top = window.ui.overlays[window.ui.overlays.length - 1];
      const gridCard = () => document.querySelectorAll('.card-grid .gh-card')[top.cards.findIndex(card => !top.selected.includes(card))];
      const pick = !top ? null : top.preview ? q('.grid-preview .confirm-btn.shown')
        : q('.grid-screen') ? (top.confirmEnabled ? q('.grid-screen > .confirm-btn.shown') : gridCard())
        : q('.choose-card-screen .gh-card') ?? q('.card-reward-screen .gh-card') ?? q('.reward-btn') ?? q('.proceed-btn.shown');
      const room = window.ui.room;
      const opt = !click && !pick && room?.kind === 'event' && !room.disabled
        ? (q('.anc-hitbox') ?? document.querySelectorAll('.event-option')[room.options.findIndex((o) => !o.IsLocked)]) : null;
      if (click) { const r = click.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
      if (opt) { const r = opt.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
      if (pick) { const r = pick.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
      const proceed = q('.proceed:not([disabled])');
      if (proceed) { const r = proceed.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
      return null;
    });
    if (at && touch) await page.touchscreen.tap(at[0], at[1]);
    else if (at) { await page.mouse.move(at[0], at[1]); await page.waitForTimeout(60); await page.mouse.down(); await page.mouse.up(); await page.mouse.move(5, 5); }
    await page.waitForTimeout(400);
  }
  await page.waitForFunction(ready, null, { timeout: 60000 });
}

/** Click the first travelable map node with the mouse (NMapPoint takes pointer enter / down / up), once it is on screen. */
export async function travel(page, touch = false) {
  const at = await page.waitForFunction(() => {
    const el = document.querySelector('.map-screen .mp.travelable');
    const st = document.querySelector('.stage-root')?.getBoundingClientRect();
    if (!el || !st) return null;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    return y > st.top + 80 && y < st.bottom - 40 ? [x, y] : null;
  }, null, { timeout: 30000 }).then((h) => h.jsonValue());
  if (touch) return page.touchscreen.tap(...at);
  await page.mouse.move(at[0], at[1]);
  await page.waitForTimeout(100);
  await page.mouse.down();
  await page.mouse.up();
}
