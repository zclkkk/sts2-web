// Screenshots of the main menu and its supported screens. Usage: URL=<build> CHROME=<path> node tools/e2e/screens.mjs <outDir>
// VIEW=<w>x<h> and ASPECT=<setting> (see start.mjs) take them at another window size / aspect ratio setting.
import { chromium } from 'playwright';
import fs from 'node:fs';
import { toCharSelect, embark, viewport, setAspect } from './start.mjs';
const out = process.argv[2] ?? '/tmp/sts2screens';
fs.mkdirSync(out, { recursive: true });
const url = process.env.URL ?? 'http://127.0.0.1:47173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/GL Driver|WebGL/.test(m.text())) errors.push(`[console] ${m.text().slice(0, 400)}`); });
page.on('dialog', (d) => d.dismiss());
const shot = async (name) => { await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${name}.png` }); console.log('shot', name); };
const go = (screen) => page.evaluate((s) => { window.ui.screen = s; window.invalidate(); }, screen);
const sub = (menu) => page.evaluate((m) => { window.ui.screen = 'menu'; window.ui.menuStack = [m]; window.invalidate(); }, menu);
const credits = async () => { await sub('settings'); await page.waitForTimeout(500); await page.locator('.st-button').first().click(); };

await page.goto(url);
await page.waitForFunction(() => window.ui?.screen === 'menu');
await setAspect(page);
await page.waitForTimeout(3000); // NMainMenu fades in from black over 3 s
await shot('00-menu-fresh');
await toCharSelect(page);
await shot('02-charselect-fresh');
const screens = ['library', 'relics', 'potions', 'stats', 'profile', 'credits'];
for (const s of screens) {
  if (s === 'credits') await credits();
  else if (s === 'profile') await sub(s);
  else await go(s);
  await shot(`10-${s}`);
  if (s === 'credits') { await page.waitForTimeout(2000); await page.keyboard.press('Escape'); await sub('compendium'); }
}
// Card and relic inspection.
await go('library');
await page.click('.cl-grid .grid-holder .card').catch((e) => errors.push('lib card ' + e.message));
await shot('21-card-inspect');
await page.keyboard.press('Escape');
await go('relics');
await page.click('.relic-entry').catch((e) => errors.push('relic entry ' + e.message));
await shot('22-relic-inspect');
await page.keyboard.press('Escape');
// in-run: ancient dialogue, pause menu (+ compendium over the run), deck view with sorting, card inspect
await page.goto(url + '?tutorials=off&seed=SCREENS1');
await page.waitForFunction(() => window.ui?.screen === 'menu');
await setAspect(page);
await toCharSelect(page);
await embark(page);
await page.waitForFunction(() => window.ui?.room?.kind === 'event', null, { timeout: 60000 });
await page.waitForTimeout(1500);
await shot('30-ancient');
for (let i = 0; i < 6 && await page.$('.ancient-next'); i++) await page.click('.ancient-next');
await shot('31-ancient-options');
await page.keyboard.press('Escape');
await shot('32-pause');
// Open the library directly over the pause menu.
await page.evaluate(() => { window.ui.subscreen = 'library'; window.invalidate(); });
await shot('33-pause-library');
await page.keyboard.press('Escape'); await page.waitForTimeout(700); await page.keyboard.press('Escape'); await page.waitForTimeout(700); // the library closes before the pause menu takes Escape
await page.evaluate(() => { window.ui.pauseOpen = false; window.ui.cardsView = { kind: 'deck' }; window.invalidate(); });
await page.click('.sort-btn >> nth=1');
await shot('34-deck-sorted');
await page.click('.ncard-grid .grid-holder .card >> nth=0');
await page.click('.ic-upgrade').catch((e) => errors.push('inspect upg ' + e.message));
await shot('35-inspect-upgrade');
// give up from the pause menu (abandon popup: Yes) → game over → Continue (badges and discoveries)
await page.keyboard.press('Escape'); await page.waitForTimeout(700); await page.keyboard.press('Escape'); await page.waitForTimeout(700);
await page.evaluate(() => { window.ui.cardsView = null; window.invalidate(); });
if (!(await page.evaluate(() => window.ui.pauseOpen))) await page.keyboard.press('Escape');
await page.screenshot({ path: `${out}/39-before-giveup.png` });
await page.click('.pause-btn >> nth=-2'); // Give Up
await page.click('.vp-btn.yes').catch((e) => errors.push('abandon popup ' + e.message));
await page.waitForSelector('.gameover', { timeout: 30000 }).catch((e) => errors.push('no game over ' + e.message));
await page.waitForSelector('.gameover .go-btn', { timeout: 30000 }).catch((e) => errors.push('no continue ' + e.message));
await shot('40-gameover');
await page.click('.gameover .go-btn').catch((e) => errors.push('continue ' + e.message));
await page.waitForTimeout(4000);
await shot('41-summary');
console.log(errors.length ? errors.join('\n') : 'no errors');
await browser.close();
