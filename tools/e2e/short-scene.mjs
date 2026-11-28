// Record displayed frames while an input resolves, even if a short effect ends before a screenshot request completes.
import { mkdir, writeFile } from 'node:fs/promises';

export async function film(page, dir) {
  await mkdir(dir, { recursive: true });
  const session = await page.context().newCDPSession(page);
  const writes = [];
  const frames = [];
  session.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
    const file = String(frames.length).padStart(4, '0') + '.jpg';
    frames.push({ file, time: metadata.timestamp });
    writes.push(writeFile(dir + '/' + file, Buffer.from(data, 'base64')));
    void session.send('Page.screencastFrameAck', { sessionId }).catch(() => { });
  });
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 74, maxWidth: 960, maxHeight: 540, everyNthFrame: 3 });
  return async () => {
    await session.send('Page.stopScreencast');
    await Promise.all(writes);
    await session.detach();
    await writeFile(dir + '/frames.json', JSON.stringify(frames));
  };
}
