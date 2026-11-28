// Capture the sound delivered to the browser output. The analysis tap leaves the speaker path intact.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

async function observeOutput(page) {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      const result = connect.call(this, target, ...args);
      if (target instanceof AudioDestinationNode && !window.captureGameAudio) {
        const stream = this.context.createMediaStreamDestination(), analyser = this.context.createAnalyser();
        connect.call(this, stream);
        connect.call(this, analyser);
        window.captureGameAudio = async duration => {
          const chunks = [], recorder = new MediaRecorder(stream.stream), data = new Float32Array(analyser.fftSize);
          let peak = 0;
          const done = new Promise(resolve => { recorder.onstop = resolve; });
          recorder.ondataavailable = e => chunks.push(e.data);
          recorder.start();
          const poll = setInterval(() => {
            analyser.getFloatTimeDomainData(data);
            for (const v of data) peak = Math.max(peak, Math.abs(v));
          }, 40);
          await new Promise(resolve => setTimeout(resolve, duration));
          clearInterval(poll);
          recorder.stop();
          await done;
          const blob = new Blob(chunks);
          return { peak, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
        };
      }
      return result;
    };
  });
}

export async function openAudioProfile(page, channel) {
  await observeOutput(page);
  await page.goto((process.env.URL ?? 'http://127.0.0.1:47173/') + '?lang=zhs&tutorials=off&seed=CONTINUE1');
  await page.waitForFunction(() => window.ui?.screen === 'menu');
  await page.evaluate(async channel => {
    const saves = G.SaveManager.Instance;
    Object.assign(saves.SettingsSave, {
      VolumeMaster: 1, VolumeBgm: channel === 'music' ? .8 : 0,
      VolumeSfx: channel === 'sfx' ? .9 : 0, VolumeAmbience: 0
    });
    saves.PrefsSave.MuteInBackground = false;
    saves.SavePrefsFile();
    saves.SaveSettings();
    await G.$.vfs.flush();
  }, channel);
  await page.reload();
  await page.waitForFunction(() => window.ui?.screen === 'menu');
}

export async function recordOutput(page, file, duration = 1800, expectSound = true) {
  await page.waitForFunction(() => typeof window.captureGameAudio === 'function');
  const { peak, bytes } = await page.evaluate(ms => window.captureGameAudio(ms), duration);
  await writeFile(file, Buffer.from(bytes));
  if (expectSound) assert.ok(peak > .0001, 'silent output in ' + file + ' (' + peak + ')');
  return peak;
}
