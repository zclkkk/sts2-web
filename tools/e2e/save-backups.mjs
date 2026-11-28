// Backup and restore a fresh run, check journal replay and the writer lock in an isolated browser profile.
// CHROME=<headless shell> node tools/e2e/save-backups.mjs [outDir]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startRun, travel, viewport, setAspect } from './start.mjs';
const out = process.argv[2] ?? '/tmp/sts2-backups';
fs.mkdirSync(out, { recursive: true });
const journalPath = 'user://journal-test.save';
const url = (process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs&seed=CONTINUE1&tutorials=off';
const touch = process.env.TOUCH === '1';
const activate = touch ? 'tap' : 'click';
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, acceptDownloads: true });
  await context.addInitScript(path => {
    if (localStorage.getItem('backup-test-seeded')) return;
    localStorage.setItem('sts2fs-j:' + path, '{"journal":true}');
    localStorage.setItem('backup-test-seeded', '1');
  }, journalPath);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.ui?.screen === 'menu', null, { timeout: 60000 });
  await setAspect(page);
  assert.equal(await page.evaluate(path => window.G.$.vfs.read(path), journalPath), '{"journal":true}');
  assert.equal(await page.evaluate(path => localStorage.getItem('sts2fs-j:' + path), journalPath), null);

  await page.evaluate(() => { window.G.SaveManager.Instance.PrefsSave.FastMode = window.G.FastModeType.Instant; });
  await startRun(page, { touch });
  await travel(page, touch);
  await page.waitForSelector('.end-turn-btn.shown:not(.disabled)');
  const snapshot = () => {
    const run = G.RunManager.Instance.State, p = run.Players[0];
    return { seed: run.Rng.StringSeed, coord: [run.CurrentMapCoord.col, run.CurrentMapCoord.row],
      character: p.Character.Id.Entry, gold: p.Gold, deck: [...p.Deck.Cards].map(c => c.Id.Entry) };
  };
  const original = await page.evaluate(snapshot);
  await page.locator('.tb-settings')[activate]();
  await page.waitForSelector('.pause-menu');
  await page.locator('.pause-btn').last()[activate]();
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  const savedRun = await page.evaluate(async () => {
    const vfs = window.G.$.vfs;
    await vfs.flush();
    const path = vfs.list('user://').find(path => path.endsWith('/current_run.save'));
    return path ? { path, content: vfs.read(path) } : null;
  });
  assert.ok(savedRun?.content, 'Save and Quit left no run to back up');

  const second = await context.newPage();
  await second.goto(url);
  await second.getByText('重新载入游戏', { exact: true }).waitFor();
  assert.equal(await second.evaluate(() => !!window.G), false);
  await second.screenshot({ path: out + '/second-tab.png' });
  await second.close();

  await page.locator('.mm-settings')[activate]();
  const bar = page.locator('.settings-scroll .nscrollbar');
  await bar.waitFor();
  const bounds = await bar.boundingBox();
  await bar[activate]({ position: { x: bounds.width / 2, y: bounds.height - 2 } });
  const downloadEvent = page.waitForEvent('download');
  await page.locator('.st-button').filter({ hasText: '下载备份' })[activate]();
  const download = await downloadEvent;
  await download.saveAs(out + '/backup.json');
  const backup = JSON.parse(fs.readFileSync(out + '/backup.json', 'utf8'));
  assert.equal(backup.format, 'sts2-web-backup');
  assert.equal(backup.files.find(file => file.path === savedRun.path)?.content, savedRun.content);
  await page.screenshot({ path: out + '/backup-settings.png' });
  await page.locator('.st-button').filter({ hasText: '申请保护' })[activate]();
  await page.locator('.vpopup').waitFor();
  await page.screenshot({ path: out + '/storage-protection.png' });
  await page.locator('.vp-btn.yes')[activate]();

  // Add a file that must disappear after a full snapshot restore.
  await page.evaluate(async () => { window.G.$.vfs.write('user://after-backup.save', '{}'); await window.G.$.vfs.flush(); });
  const choose = page.waitForEvent('filechooser');
  await page.locator('.st-button').filter({ hasText: /^恢复$/ })[activate]();
  const preRestore = page.waitForEvent('download');
  await (await choose).setFiles(out + '/backup.json');
  await (await preRestore).saveAs(out + '/before-restore.json');
  await page.locator('.vpopup').waitFor();
  await page.screenshot({ path: out + '/restore-confirm.png' });
  await Promise.all([page.waitForEvent('load'), page.locator('.vp-btn.yes')[activate]()]);
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  assert.equal(await page.evaluate(() => window.G.$.vfs.read('user://after-backup.save')), null);
  assert.equal(await page.evaluate(path => window.G.$.vfs.read(path), savedRun.path), savedRun.content);
  await page.locator('.mm-continue')[activate]();
  await page.waitForFunction(() => window.ui?.screen === 'run' && window.G.RunManager.Instance.State?.CurrentRoom);
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  assert.deepEqual(await page.evaluate(snapshot), original);
  const round = await page.evaluate(() => G.CombatManager.Instance.DebugOnlyGetState().RoundNumber);
  await page.locator('.end-turn-btn.shown:not(.disabled)')[activate]();
  await page.waitForFunction(n => G.CombatManager.Instance.DebugOnlyGetState()?.RoundNumber > n, round);
  await page.locator('.end-turn-btn.shown:not(.disabled)').waitFor();
  await page.locator('.combat-ui .card-node .card').first().waitFor();
  await page.locator('.combat-banner').first().waitFor({ state: 'hidden' });
  await page.screenshot({ path: out + '/restored-run.png' });
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log('OK journal replay, writer lock, download, restore and continuation');
} finally { await browser.close(); }
