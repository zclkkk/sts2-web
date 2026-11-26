// IndexedDB write and restore failure regression in an isolated browser profile.
// CHROME=<headless shell> [URL=<dev server>] node tools/e2e/save-reliability.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
  const page = await browser.newPage();
  await page.goto(process.env.URL ?? 'http://127.0.0.1:47173/');
  await page.waitForFunction(() => window.G && window.ui?.screen === 'menu');
  const result = await page.evaluate(async () => {
    const G = window.G, vfs = G.$.vfs;
    const prefix = 'user://reliability-test/', path = prefix + 'probe.save';
    const io = new G.GodotFileIo().$ctor_GodotFileIo(prefix.slice(0, -1));
    const disk = async () => {
      const db = await new Promise((ok, fail) => { const r = indexedDB.open('sts2fs', 1); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
      try {
        const store = db.transaction('files').objectStore('files');
        const read = (p) => new Promise((ok, fail) => { const r = store.get(p); r.onsuccess = () => ok(r.result ?? null); r.onerror = () => fail(r.error); });
        return await Promise.all([read(path), read(path + '.backup')]);
      } finally { db.close(); }
    };
    const put = IDBObjectStore.prototype.put;
    const abortNextWrite = () => {
      IDBObjectStore.prototype.put = function (value, key) {
        const request = put.call(this, value, key);
        if (String(key).startsWith(prefix)) {
          IDBObjectStore.prototype.put = put;
          queueMicrotask(() => this.transaction.abort());
        }
        return request;
      };
    };

    io.WriteFile$String_String('probe.save', '{"version":1}');
    await vfs.flush();
    io.WriteFile$String_String('probe.save', '{"version":2}');
    await vfs.flush();
    const before = await disk();

    let reported = 0, rejected = false;
    G.$.setStorageErrorHandler(() => reported++);
    abortNextWrite();
    try { await io.WriteFileAsync$String_String('probe.save', '{"version":3}'); } catch { rejected = true; }
    const after = await disk();
    const memory = vfs.read(path);
    await io.WriteFileAsync$String_String('probe.save', '{"version":4}');
    await vfs.flush();
    const retried = await disk();

    abortNextWrite();
    const first = vfs.writeSave(path, '{"version":5}');
    const second = vfs.writeSave(path, '{"version":6}');
    await Promise.allSettled([first, second]);
    await vfs.flush();
    const queued = await disk();

    const snapshot = vfs.list('user://').map(p => [p, vfs.read(p)]);
    let restoreFailed = false;
    abortNextWrite();
    try { await vfs.restore([[path, '{"version":7}']]); } catch { restoreFailed = true; }
    if (JSON.stringify(snapshot) !== JSON.stringify(vfs.list('user://').map(p => [p, vfs.read(p)]))) throw new Error('Failed restore changed files');
    await vfs.flush();
    // Failed restore remains retryable. Success freezes stale writers until reload.
    await vfs.restore(snapshot);
    if (!vfs.restored) throw new Error('Restore did not block stale writers');
    return { backend: vfs.backend, before, after, rejected, reported, memory, retried, queued, restoreFailed };
  });
  assert.equal(result.backend, 'indexeddb');
  assert.deepEqual(result.before, ['{"version":2}', '{"version":1}']);
  assert.deepEqual(result.after, result.before, 'Failed save changed the previous primary or backup');
  assert.equal(result.memory, '{"version":2}');
  assert.equal(result.rejected, true, 'Async write reported success before commit');
  assert.ok(result.reported > 0);
  assert.deepEqual(result.retried, ['{"version":4}', '{"version":2}']);
  assert.deepEqual(result.queued, ['{"version":6}', '{"version":4}']);
  assert.equal(result.restoreFailed, true);
  console.log('OK', result);
} finally { await browser.close(); }
