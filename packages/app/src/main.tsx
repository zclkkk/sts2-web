import { render } from 'preact';
import './style.css';
import { G, $ } from './game';
import { ui, setRenderer, startLoop, invalidate, type Screen } from './store';
import { DevConsole } from './ui/devconsole'; // before the modules below: its key listener must be the first one registered
import { atlasFrame, imageUrl, loadAssetIndex } from './assets';
import { preloadLocalization, addListedFiles, appText, loc } from './i18n';
import { sceneIndex } from './render/scene';
import { installFilters } from './filters';
import { installBridge } from './bridge';
import { acquireSaveLock, saveMetadata } from './saves';
import './render/vfx-cards';
import './render/card-exhaust';
import './render/vfx-attacks';
import './render/vfx-misc';
import { loadAudioIndex, setVolumes, resolveSfx } from './audio';
import { showEarlyAccessDisclaimer } from './ui/disclaimer';
import { MainMenu } from './ui/menu';
import { RunScreen } from './ui/run';
import { combatHotkey } from './ui/combat';
import { Tip } from './ui/tooltip';
import { openPauseMenu, toggleCardsView, closeCardsView } from './ui/pause';
import { ftueActive } from './ui/ftue';
import { InspectLayer, inspectActive } from './ui/cards-view';
import { loadShader } from './render/canvas';
import { fullScreenScene } from './render/scene';
import { Backdrop } from './ui/backdrop';
import { CardLibrary, RelicCollection, PotionLab } from './ui/compendium';
import { Stats } from './ui/stats';
import { RunHistory } from './ui/history';
import { TransitionLayer, transitionView } from './ui/transition';
import { confirmPopup, ModalLayer } from './ui/modal';
import { topBarMapPressed } from './ui/map';
import { fit, turned } from './view';
import './anchors.css'; // last: it adjusts what the other stylesheets place

window.addEventListener('resize', () => { fit(); invalidate(); });
// While turned, page coordinates are reported as the unturned stage sees them (x = page y, y = width − page x), so
// every client → stage conversion in the views (and Pixi's) stays as written.
// ponytail: patches DOM prototypes; move to explicit stage-coordinate helpers if another transform is ever needed
{
  const P = MouseEvent.prototype;
  const orig = (k: string) => Object.getOwnPropertyDescriptor(P, k)!.get as (this: MouseEvent) => number;
  const cx = orig('clientX'), cy = orig('clientY'), mx = orig('movementX'), my = orig('movementY');
  const def = (k: string, get: (this: MouseEvent) => number) => Object.defineProperty(P, k, { get, configurable: true, enumerable: true });
  def('clientX', function () { return turned ? cy.call(this) : cx.call(this); });
  def('clientY', function () { return turned ? window.innerWidth - cx.call(this) : cy.call(this); });
  def('movementX', function () { return turned ? my.call(this) : mx.call(this); });
  def('movementY', function () { return turned ? -mx.call(this) : my.call(this); });
  const rect = Element.prototype.getBoundingClientRect;
  // Some WebKit versions omit CSS zoom from DOM rects, but pointer coordinates still use viewport pixels.
  // Detect the behavior rather than the browser: newer WebKit and other engines already include zoom.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;width:1px;height:1px;zoom:2;visibility:hidden';
  document.body.append(probe);
  const unscaledZoomRects = getComputedStyle(probe).zoom === '2' && rect.call(probe).width === 1;
  probe.remove();
  Element.prototype.getBoundingClientRect = function () {
    let r = rect.call(this);
    const stage = unscaledZoomRects ? this.closest('.stage-root') : null;
    if (stage) {
      const zoom = Number(getComputedStyle(stage).zoom);
      r = new DOMRect(r.x * zoom, r.y * zoom, r.width * zoom, r.height * zoom);
    }
    // Normalize zoom before rotating back, since the rotation offset is in viewport pixels too.
    return turned ? new DOMRect(r.top, window.innerWidth - r.right, r.height, r.width) : r;
  };
}
// a finger captures its pointer to the element it lands on, so a dragged card would never enter the enemy under it:
// released, touch drags hover what they pass over like the mouse
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') (e.target as Element).releasePointerCapture?.(e.pointerId); }, true);

/** NInputManager defaults outside Escape: A/S/X/D open the draw/discard/exhaust piles and the deck, M the map. */
function runHotkey(key: string) {
  if (ui.screen !== 'run' || ui.pauseOpen || ui.subscreen || ftueActive()) return;
  if (combatHotkey(key)) return;
  const k = key.toLowerCase();
  const pile = ({ a: 'draw', s: 'discard', x: 'exhaust', d: 'deck' } as Record<string, 'draw' | 'discard' | 'exhaust' | 'deck'>)[k];
  if (pile && (pile === 'deck' || document.querySelector('.combat .combat-ui'))) toggleCardsView(pile);
  else if (k === 'm' && !ui.gameOver && ui.room?.kind !== 'maproom') topBarMapPressed(); // NTopBarMapButton's viewMap hotkey
  else return;
  invalidate();
}
const SCREENS: Partial<Record<Screen, () => any>> = {
  library: CardLibrary, relics: RelicCollection, potions: PotionLab,
  history: RunHistory, stats: Stats,
};
/** A routed screen as its own component (keyed), so its hooks never mix with App's or another screen's. */
function ScreenView({ s }: { s: Screen }) { const S = SCREENS[s]; return S ? <S key={s} /> : null; }
// the right mouse button is a game input (cancel a play, inspect a card, draw on the map): never the browser's menu
window.addEventListener('contextmenu', (e) => e.preventDefault(), true);
// Escape closes the topmost panel; in a run with nothing open it brings up the pause menu (NHotkeyManager "pause")
window.addEventListener('keydown', (e) => {
  // NPeekButton's hotkey (MegaInput.peek = Space) on an overlay screen that has one
  const top = ui.overlays[ui.overlays.length - 1];
  if (e.code === 'Space' && ui.screen === 'run' && top?.peekEnabled && !(e.target as HTMLElement)?.closest?.('input, textarea')) {
    e.preventDefault();
    if (!e.repeat) top.togglePeek();
    return;
  }
  const el = e.target as HTMLInputElement;
  if (el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes(el.type))) return; // typing
  if (e.key !== 'Escape') { runHotkey(e.key); return; }
  const closers = document.querySelectorAll<HTMLElement>('[data-esc]'); // inner modals (card inspect) mark their close control
  const close = closers[closers.length - 1];
  if (close) { close.click(); return; }
  else if (ui.subscreen) ui.subscreen = null;
  else if (ui.cardsView) closeCardsView();
  else if (ui.screen === 'run' && !ui.gameOver && !ui.pauseOpen) openPauseMenu();
  invalidate();
});
// dev only: ?scene=scenes/rest_site/hive_rest_site.tscn shows one converted scene full-screen (renderer checks)
const debugScene = import.meta.env.DEV ? new URLSearchParams(location.search).get('scene') : null;
function App() {
  // AbstractMegaRichTextEffect: PrefsSave.TextEffectsEnabled turns wavy / shaky text off
  document.body.classList.toggle('no-text-fx', !tryOr(() => G.SaveManager.Instance.PrefsSave.TextEffectsEnabled, true));
  if (debugScene && ui.screen !== 'boot') return <div class="viewport"><div class="stage-root"><Backdrop id={debugScene} build={() => fullScreenScene(debugScene)} /></div></div>;
  return (
    <>
      <div class="viewport">
        <div class="stage-root">
          {ui.screen === 'boot' && <div class="boot">Loading…</div>}
          {ui.screen === 'menu' && <MainMenu />}
          {ui.screen === 'run' && <RunScreen />}
          <ScreenView s={ui.screen} />
        </div>
      </div>
      <TransitionLayer />
      {ui.subscreen && <div class="viewport"><div class="stage-root subscreen-root"><ScreenView s={ui.subscreen} /></div></div>}
      {inspectActive() && <div class="viewport"><div class="stage-root settings-root"><InspectLayer /></div></div>}
      <ModalLayer />
      <Tip />
      {ui.toast && <div class="toast" onClick={() => { ui.toast = ''; invalidate(); }}>{ui.toast}</div>}
      <DevConsole />
    </>
  );
}

async function boot() {
  fit();
  const root = document.getElementById('app')!;
  setRenderer(() => render(<App />, root));
  startLoop();
  installFilters();
  // tables must be fetched before init; the last chosen language is mirrored outside the (not yet loaded) SettingsSave,
  // and until one is chosen the device's language applies
  const lang = new URLSearchParams(location.search).get('lang') ?? safeGet('sts2web.lang') ?? G.platformLanguage(navigator.languages);
  await Promise.all([loadAssetIndex(), preloadLocalization(lang === 'eng' ? ['eng'] : ['eng', lang]), sceneIndex().then(addListedFiles), loadAudioIndex()]);
  $.setImageResourceExists((path: string) => !!(imageUrl(path) || atlasFrame(path, false)));
  $.setGodotLogSink((level: string, msg: string) => (level === 'error' ? console.error(msg) : level === 'warn' ? console.warn(msg) : undefined));
  installBridge();
  let warned = false;
  $.setStorageErrorHandler((path: string, err: unknown) => {
    console.error('save write failed', path, err);
    if (!warned) { warned = true; ui.toast = appText('storageFull'); invalidate(); }
  });
  if (!await acquireSaveLock()) {
    setRenderer(() => render(<div class="boot">{appText('saveTabOpen', lang)}<br /><button onClick={() => location.reload()}>{appText('reloadGame', lang)}</button></div>, root));
    invalidate();
    return;
  }
  await $.vfs.mount();
  const saveIssue = G.initGame({});
  const prefs = G.SaveManager.Instance.PrefsSave;
  prefs.UploadData = false;
  // players only get Normal/Fast (NFastModeTickbox); Instant is a test mode in which some event animation loops spin
  if (prefs.FastMode === G.FastModeType.Instant) prefs.FastMode = G.FastModeType.Fast;
  if (!$.vfs.persistent) ui.toast = appText('noStorage');
  const st = G.SaveManager.Instance.SettingsSave;
  fit(); // SettingsSave.AspectRatioSetting is known now
  setVolumes({ master: st.VolumeMaster, music: st.VolumeBgm, sfx: st.VolumeSfx, amb: st.VolumeAmbience });
  // always: a saved SettingsSave.Language may differ from the tables fetched above (the device's language changed)
  G.SaveManager.Instance.SettingsSave.Language = lang;
  G.LocManager.Instance.SetLanguage(lang);
  document.documentElement.dataset.lang = lang; // style.css: FontManager's per-language font substitution
  await transitionView.FadeOut(); // NGame.LaunchMainMenu: after the logo animation, before the menu fades in
  if (saveIssue) {
    const label = (key: string) => loc('main_menu_ui', key);
    const report = confirmPopup({ header: label('INVALID_SAVE_POPUP.title'), body: label('INVALID_SAVE_POPUP.description_' + saveIssue),
      no: label('INVALID_SAVE_POPUP.dismiss'), yes: label('NETWORK_ERROR.report_bug') });
    void report.then(open => {
      if (open) window.open('https://github.com/zclkkk/sts2-web/issues/new', '_blank', 'noopener');
      showEarlyAccessDisclaimer();
    });
  }
  ui.screen = 'menu';
  invalidate();
  (window as any).G = G;
  (window as any).ui = ui;
  (window as any).invalidate = invalidate;
  if (import.meta.env.DEV) Object.assign(window, { __loadShader: loadShader, __resolveSfx: resolveSfx }); // tools/e2e/shaders.mjs, audio.mjs
  // NGame._Notification(WM_CLOSE_REQUEST) → Quit: closing the tab saves settings, prefs, progress and the profile
  const saveOnHide = () => {
    if ($.vfs.restored) return;
    $.vfs.setUnloading(true);
    try { saveMetadata(); } catch (e) { console.warn('save on hide', e); }
  };
  window.addEventListener('pageshow', (e) => { if (e.persisted) $.vfs.setUnloading(false); });
  window.addEventListener('pagehide', saveOnHide);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveOnHide(); else $.vfs.setUnloading(false); });
  const qs = new URLSearchParams(location.search);
  if (qs.get('tutorials') === 'off') { G.SaveManager.Instance.SetFtuesEnabled(false); G.SaveManager.Instance.SettingsSave.SeenEaDisclaimer = true; }
}
function tryOr<T>(f: () => T, d: T) { try { return f() ?? d; } catch { return d; } }
function safeGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
boot().catch((e) => {
  console.error(e);
  document.getElementById('app')!.innerHTML = `<pre class="fatal">${String(e?.stack ?? e)}</pre>`;
});
