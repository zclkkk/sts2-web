// Reload a real profile with a damaged progress or preference file, with and without a usable backup.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
const touch = process.env.TOUCH === '1', out = process.env.SHOTS ?? '_work/shots/node-batch3/' + (touch ? 'touch' : 'desktop');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  for (const [file, backup] of [['prefs', false], ['progress', false], ['progress', true]]) {
    const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1280, height: 720 }, hasTouch: touch, isMobile: touch });
    await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?tutorials=off&lang=zhs');
    await page.locator('.mm-single_player').waitFor();
    assert.equal(await page.locator('.vpopup').count(), 0);
    const path = await page.evaluate(async file => {
      const sm = G.SaveManager.Instance;
      sm.SavePrefsFile();
      sm.SaveProgressFile();
      sm.SaveSettings();
      const fs = G.$.vfs;
      await fs.flush();
      return fs.list('user://').find(p => p.endsWith('/' + file + '.save'));
    }, file);
    assert.ok(path, file + ' was saved');
    await page.addInitScript(({ path, backup }) => {
      if (!backup) localStorage.setItem('sts2fs-j:' + path + '.backup', 'broken');
      localStorage.setItem('sts2fs-j:' + path, 'broken');
    }, { path, backup });
    if (backup) await page.evaluate(async p => {
      G.$.vfs.write(p + '.backup', G.$.vfs.read(p));
      await G.$.vfs.flush();
    }, path);
    await page.reload();
    await page.locator('.mm-single_player').waitFor();
    const dialog = page.locator('.vpopup');
    if (!backup) {
      await dialog.waitFor();
      const key = file === 'prefs' ? 'settings' : file;
      const description = await page.evaluate(key => new G.LocString().$ctor_LocString('main_menu_ui', 'INVALID_SAVE_POPUP.description_' + key).GetFormattedText(), key);
      assert.ok((await dialog.textContent()).replace(/\s/g, '').includes(description.replace(/\s/g, '')), (await dialog.textContent()) + ' / ' + description);
      await page.locator('.transition-rect').waitFor({ state: 'hidden' });
      await page.screenshot({ path: out + '/startup-' + file + '.png' });
      await dialog.locator('.no')[touch ? 'tap' : 'click']();
      await dialog.waitFor({ state: 'detached' });
    } else assert.equal(await dialog.count(), 0);
    await page.locator('.mm-single_player')[touch ? 'tap' : 'click']();
    await page.locator('.sp-mode').first().waitFor();
    await page.close();
    console.log('OK', file, backup ? 'backup recovery' : 'error and dismissal');
  }
} finally { await browser.close(); }
