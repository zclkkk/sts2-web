// Port notes in Chinese / English, language changes, and paging into the unchanged original notes.
// Usage: CHROME=<path> [VIEW=2580x1080 ASPECT=Auto] node tools/e2e/patchnotes.mjs <outDir>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { viewport, setAspect } from './start.mjs';
import { portPatchNotes } from '../../packages/app/src/port-patchnotes.ts';

const portDates = portPatchNotes.map(({ date }) => date);
const originalIndex = JSON.parse(fs.readFileSync(new URL('../../assets/patch_notes/index.json', import.meta.url), 'utf8'));
assert.ok(portDates.length && originalIndex.length, 'expected both port and original notes');
const dateLabel = (date, locale) => {
  const [year, month, day] = date.replace(/\.md$/, '').split('_').map(Number);
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
    .format(Date.UTC(year, month - 1, day));
};
const originalDate = dateLabel(originalIndex.at(-1), 'en-US');

const out = process.argv[2] ?? '/tmp/sts2patchnotes';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport }); // isolated profile; never touches player saves
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const content = page.locator('.pn-text');
const expectText = (text) => page.waitForFunction((s) => document.querySelector('.pn-text')?.textContent.includes(s), text);
const expectDate = (date) => page.waitForFunction((s) => document.querySelector('.pn-date')?.textContent === s, date);
const expectPortNote = async (date, language) => {
  await expectDate(dateLabel(date, language === 'zhs' ? 'zh-CN' : 'en-US'));
  await expectText(language === 'zhs' ? '移植版更新' : 'Web Port Updates');
};
const shot = async (name) => {
  await page.waitForTimeout(1200); // let the menu logo fade and the notes finish opening
  await page.screenshot({ path: `${out}/${name}.png` });
};
try {
  await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs');
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await setAspect(page);
  await page.click('.ea-proceed');
  await page.waitForSelector('.ea-panel', { state: 'detached' });
  await page.click('.pn-button');
  await expectPortNote(portDates[0], 'zhs');
  assert.equal(await page.locator('.pn-next').count(), 0, 'newest page has no newer arrow');
  await shot('zhs');
  for (const date of portDates.slice(1)) {
    await page.click('.pn-prev');
    await expectPortNote(date, 'zhs');
  }
  await page.keyboard.press('ArrowLeft');
  await expectDate(originalDate);
  const originalText = await content.innerText();
  assert.ok(originalText.replace(originalDate, '').trim(), 'original note has a body');
  assert.ok(!originalText.includes('移植版更新'), 'original page has no port heading');
  const original = await content.innerHTML();
  await shot('original');
  await page.keyboard.press('ArrowRight');
  await expectPortNote(portDates.at(-1), 'zhs');
  for (const date of portDates.slice(0, -1).reverse()) {
    await page.click('.pn-next');
    await expectPortNote(date, 'zhs');
  }
  // Change the language through settings, then reopen the same page without reloading.
  let english;
  for (const [language, code] of [['English', 'eng'], ['Français', 'fra'], ['中文', 'zhs']]) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pn-screen', { state: 'detached' });
    await page.click('.mm-settings');
    await page.click('.std-face');
    await page.locator('.std-item').getByText(language, { exact: true }).click();
    await page.waitForFunction((l) => window.G.LocManager.Instance.Language === l, code);
    await page.click('.settings-screen .back-btn');
    await page.click('.pn-button');
    await expectPortNote(portDates[0], code);
    if (code === 'fra') assert.equal(await content.innerHTML(), english, 'French falls back to the English note');
    await shot(code);
    if (code === 'eng') {
      english = await content.innerHTML();
      for (const date of portDates.slice(1)) {
        await page.keyboard.press('ArrowLeft');
        await expectPortNote(date, 'eng');
      }
      await page.click('.pn-prev');
      await expectDate(originalDate);
      assert.equal(await content.innerHTML(), original, 'original notes stay identical across languages');
      for (const date of portDates.toReversed()) {
        await page.keyboard.press('ArrowRight');
        await expectPortNote(date, 'eng');
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log('OK: port notes, original boundary, language switching and English fallback');
} catch (e) {
  await page.screenshot({ path: `${out}/fail.png` });
  throw e;
} finally {
  await browser.close();
}
