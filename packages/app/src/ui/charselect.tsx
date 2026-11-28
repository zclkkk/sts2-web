// NCharacterSelectScreen (screens/character_select_screen.tscn), singleplayer: the character's animated background
// (AnimatedBg, render/scene charSelectBg), the info panel, the character buttons, the ascension panel and the back /
// embark buttons, as a submenu over the blurred main menu.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'preact/hooks';
import { G, $, list } from '../game';
import { playOneShot, stopMusic } from '../audio';
import { imageUrl, atlasFrame, frameByName, frameStyle } from '../assets';
import { hsvFilter } from '../filters';
import { loc } from '../i18n';
import { startRun } from '../flow';
import { acceptTutorialsFtue } from './ftue';
import { RichText } from './richtext';
import { setTip } from './tooltip';
import { BackButton, ConfirmButton, NGoldArrowButton } from './buttons';
import { charSelectBg, regentZones, regentSkin } from '../render/scene';
import { tint } from '../filters';
import { useFit } from './card';
import { transitionView } from './transition';
import { characters, maxAscension, popMenu } from './menu';
import { DreadSetup, ModeInfo, ModeHeading } from './mode-setup';

const safe = <T,>(f: () => T, d: T) => { try { return f(); } catch { return d; } };
const fmt = (ls: any) => safe(() => ls?.GetFormattedText?.() ?? String(ls ?? ''), '');
const cl = (k: string) => safe(() => new G.LocString().$ctor_LocString('characters', k).GetFormattedText(), '');
const EXPO_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
const isRandom = (c: any) => !!G.RandomCharacter && c instanceof G.RandomCharacter;
const shake = () => safe(() => $.ext('MegaCrit.Sts2.Core.Nodes.NGame').Instance.ScreenShake(G.ShakeStrength.Weak, G.ShakeDuration.Short, 90), null);
const modes = G.GameMode;
function preferredAscension(mode: number, character: any) {
  if (mode === modes.Dread || isRandom(character)) return maxAscension(mode);
  const progress = G.SaveManager.Instance.Progress;
  const level = mode === modes.Blitz ? progress.PreferredBlitzAscension : progress.CharacterStats.GetValueOrDefault(character.Id)?.PreferredAscension;
  return G.AscensionManager.ClampToMode(mode, level ?? 0);
}

interface Sel { c: any; locked: boolean; n: number }
let embarking = false;
export function CharSelect({ mode }: { mode: number }) {
  const dread = mode === modes.Dread, blitz = mode === modes.Blitz;
  const progress = G.SaveManager.Instance.Progress;
  const [pending, setPending] = useState(() => dread ? progress.PendingSingleplayerDreadWinStreakResult : null);
  const rotationResult = !!pending && G.ModelId.op_Equality(pending.CharacterId, G.ModelDb.GetId$_T1(G.RotatingCharacter));
  const resetWithoutStreak = !!pending?.WasReset && !pending.WinStreakBeforeReset;
  const rotationCharacter = (offset: number) => {
    const saved = pending.InitialRotatingCharacterBeforeReset;
    const start = saved && saved.Entry !== G.ModelId.none.Entry ? saved : G.ModelDb.Character(G.Ironclad).Id;
    const id = G.AscensionHelper.GetRotatingCharacterIdForStreak(start, pending.WinStreakBeforeReset + offset);
    return G.ModelDb.GetById(G.CharacterModel, id);
  };
  const rotationInProgress = dread && G.AscensionHelper.GetCurrentRotatingDreadWinStreak(false) > 0;
  const preferredKey = dread ? 'PreferredDreadCharacter' : blitz ? 'PreferredBlitzCharacter' : 'PreferredStandardCharacter';
  const modeId = dread ? 'dread' : blitz ? 'blitz' : 'standard';
  const [info, setInfo] = useState<'first' | 'open' | null>(() =>
    mode !== modes.Standard && !G.SaveManager.Instance.SeenPopup(modeId + '_disclaimer') ? 'first' : null);
  const chars = characters();
  // the random button only once every character is unlocked
  const random = !dread && chars.every((x) => !x.locked) ? safe(() => G.ModelDb.Character(G.RandomCharacter), null) : null;
  const showRotatingCharacter = rotationInProgress || (rotationResult && !resetWithoutStreak);
  const special = showRotatingCharacter ? G.ModelDb.Character(G.RotatingCharacter) : random;
  const buttons = [...chars, ...(special ? [{ c: special, locked: false }] : [])];
  const [sel, setSel] = useState<Sel | null>(null);
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [rotating, setRotating] = useState(dread && !rotationInProgress && !!progress.PreferredDreadRotatingTickboxOnSingleplayer);
  const result = pending && !resetWithoutStreak && sel?.c.Id.Entry === pending.CharacterId.Entry ? pending : null;
  const lockedControls = busy || !!result;
  const resolveCharacter = (c: any) => c instanceof G.RotatingCharacter
    ? rotationResult && !resetWithoutStreak ? rotationCharacter(0) : G.AscensionHelper.GetNextRotatingDreadCharacter(false) : c;
  const max = sel && !sel.locked ? maxAscension(mode) : 0;
  /** NCharacterSelectScreen.SelectCharacter (+ StartRunLobby's ascension for the character). */
  const select = (c: any, locked: boolean) => {
    setLevel(locked ? 0 : preferredAscension(mode, c));
    if (sel?.c === c) return;
    const display = resolveCharacter(c);
    if (!isRandom(c)) playOneShot(display.CharacterSelectSfx);
    shake();
    void charSelectBg(locked ? null : isRandom(c) ? 'random_character' : String(display.Id.Entry).toLowerCase());
    setSel({ c, locked, n: (sel?.n ?? 0) + 1 });
  };
  useEffect(() => {
    embarking = false;
    if (resetWithoutStreak) {
      if (rotationResult) progress.PreferredDreadCharacter = rotationCharacter(1).Id;
      progress.PendingSingleplayerDreadWinStreakResult = null;
      setPending(null);
      G.SaveManager.Instance.SaveProgressFile();
    }
    const initial = buttons.find(b => b.c.Id.Entry === progress[preferredKey]?.Entry) ?? buttons[0];
    select(initial.c, initial.locked);
    return () => { void charSelectBg(null); };
  }, []);
  const changeLevel = (next: number) => {
    setLevel(next);
    const progress = G.SaveManager.Instance.Progress;
    if (mode === modes.Blitz) progress.PreferredBlitzAscension = next;
    else if (sel && !isRandom(sel.c)) progress.GetOrCreateCharacterStats(sel.c.Id).PreferredAscension = next;
  };
  const embark = async () => {
    if (!sel || sel.locked || lockedControls || embarking) return;
    embarking = true;
    setBusy(true);
    await acceptTutorialsFtue();
    const continuingRotation = sel.c instanceof G.RotatingCharacter;
    const beginningRotation = dread && !rotationInProgress && rotating;
    let c = continuingRotation ? G.AscensionHelper.GetNextRotatingDreadCharacter(false) : sel.c;
    if (dread) progress.PreferredDreadRotatingTickboxOnSingleplayer = beginningRotation || continuingRotation;
    if (beginningRotation) progress.CurrentSingleplayerDreadStartingCharacterForRotation = c.Id;
    progress[preferredKey] = beginningRotation ? G.ModelDb.Character(G.RotatingCharacter).Id : sel.c.Id;
    if (isRandom(c)) {
      // RollRandomCharacter, then its shake, sfx and background for a second
      const all = chars.map(({ c }) => c);
      c = all[Math.floor(Math.random() * all.length)];
      shake();
      playOneShot(c.CharacterSelectSfx);
      void charSelectBg(String(c.Id.Entry).toLowerCase());
      await new Promise((r) => setTimeout(r, 1000));
    }
    stopMusic();
    playOneShot(c.CharacterTransitionSfx);
    await transitionView.FadeOut(0.8, c.CharacterSelectTransitionPath);
    await startRun(c, { ascension: level, mode, rotatingDread: continuingRotation || beginningRotation });
  };
  const display = resolveCharacter(sel?.c);
  useEffect(() => {
    if (!result || info) return;
    // Hold input while the old chain breaks or its new link appears, then remember the result once.
    const delay = result.WasReset ? 1900 + Math.min(5, result.WinStreakBeforeReset) * 180 : 1500;
    const timer = setTimeout(() => {
      if (rotationResult) {
        const next = rotationCharacter(1);
        if (result.WasReset) {
          select(next, false);
          progress.PreferredDreadCharacter = next.Id;
        } else {
          const nextDisplay = G.AscensionHelper.GetNextRotatingDreadCharacter(false);
          void charSelectBg(nextDisplay.Id.Entry.toLowerCase());
        }
      }
      progress.PendingSingleplayerDreadWinStreakResult = null;
      G.SaveManager.Instance.SaveProgressFile();
      setPending(null);
    }, delay);
    return () => clearTimeout(timer);
  }, [result, info]);
  useEffect(() => {
    const host = document.querySelector<HTMLElement>('.menu > .stage-host');
    if (!dread || !display || !host) return;
    host.style.filter = `grayscale(1) contrast(${display.DreadBgContrast}) brightness(${display.DreadBgBrightness})`;
    return () => { host.style.filter = ''; };
  }, [dread, display]);
  return (
    <div class={'charselect ' + modeId + '-select'} data-mode={modeId} style={dread ? { '--button-material': hsvFilter(0, .5, .9) } : undefined}>
      <div inert={!!info}>
        {mode !== modes.Standard && <ModeHeading blitz={blitz} openInfo={() => setInfo('open')} />}
        {sel && !sel.locked && safe(() => sel.c.Id.Entry === 'REGENT', false) && <RegentHovers key={sel.n} />}
        {sel && !dread && <InfoPanel key={sel.n} c={sel.c} locked={sel.locked} />}
        {sel && dread && <DreadSetup character={sel.c} display={display} rotating={rotating} showTick={!rotationInProgress && !(sel.c instanceof G.RotatingCharacter)} result={result}
          disabled={lockedControls} onRotate={setRotating} />}
        <div class="chs-buttons" style={{ left: `${960 - (buttons.length * 116 - 16) / 2}px` }}>
          {buttons.map(({ c, locked }) => (
            <CharacterSelectButton c={c} locked={locked} selected={sel?.c === c} enabled={!lockedControls && !info} resolved={resolveCharacter(c)} onSelect={() => select(c, locked)} />
          ))}
        </div>
        {sel && !sel.locked && mode !== modes.Dread && max > 0 && <AscensionPanel key={sel.n} level={level} max={max} mode={mode} onChange={changeLevel} />}
        <BackButton enabled={!lockedControls} onClick={popMenu} />
        <ConfirmButton enabled={!!sel && !sel.locked && !lockedControls} onClick={() => void embark()} />
      </div>
      {info && <ModeInfo mode={modeId} delayed={info === 'first'} close={() => setInfo(null)} />}
    </div>
  );
}

/** NRegentCharacterSelectBg's constellation hover Controls (under the rest of the screen). */
function RegentHovers() {
  const [zones, setZones] = useState<ReturnType<typeof regentZones>>(null);
  // the background loads asynchronously after the selection
  useEffect(() => $.onFrame(() => { const z = regentZones(); if (z) setZones(z); return !z; }), []);
  if (!zones) return null;
  return <>{zones.map((z) => <div class="chs-bg-hover" style={{ left: `${z.x}px`, top: `${z.y}px`, width: `${z.w}px`, height: `${z.h}px` }}
    onPointerEnter={() => regentSkin(z.skin)} onPointerLeave={() => regentSkin('normal')} />)}</>;
}

/**
 * InfoPanel (296, 345)–(822, 779), sliding in from 300 px to the left (0.5 s Expo Out) on every selection, over its
 * fuzzy nine-patch: the name (Spectral Bold 80, auto-sized down to 48), HP and gold, the description and the starting
 * relic. Locked characters show the unlock text and the relic's silhouette; Random shows ?? and no relic.
 */
function InfoPanel({ c, locked }: { c: any; locked: boolean }) {
  const random = isRandom(c);
  const name = locked ? loc('main_menu_ui', 'CHARACTER_SELECT.locked.title') : cl(c.CharacterSelectTitle);
  const desc = locked ? safe(() => c.GetUnlockText().GetFormattedText(), '') : cl(c.CharacterSelectDesc);
  const relic = random ? null : safe(() => list(c.StartingRelics)[0], null);
  const unknown = locked || random;
  const nameRef = useRef<HTMLDivElement>(null), relicRef = useRef<HTMLDivElement>(null);
  useFit(nameRef, `csn|${name}`, 80, 48, (el) => el.scrollWidth <= el.clientWidth);
  useFit(relicRef, `csr|${relic ? fmt(relic.Title) : ''}|${locked}`, 24, 12, (el) => el.scrollHeight <= 57);
  const tb = (n: string) => frameStyle(frameByName('ui_atlas', 'top_bar/' + n), 40, 40);
  const icon = relic ? atlasFrame(safe(() => relic.IconPath, '')) : null;
  const outline = relic ? atlasFrame(safe(() => relic.PackedIconOutlinePath, '')) : null;
  return (
    <div class="chs-info">
      <div class="chs-info-bg" style={{ borderImageSource: `url(${imageUrl('images/ui/fuzzy_nine_patch_char_select.png')})` }} />
      <div class="chs-info-box">
        <div class="chs-name" ref={nameRef}>{name}</div>
        <div class="chs-spacer">
          <div class="chs-stats">
            <div class="chs-stat"><div style={tb('top_bar_heart')} /><span class="hp">{unknown ? '??/??' : `${c.StartingHp}/${c.StartingHp}`}</span></div>
            <div class="chs-stat chs-gold"><div style={tb('top_bar_gold')} /><span class="gold">{unknown ? '???' : String(c.StartingGold)}</span></div>
          </div>
        </div>
        <div class="chs-desc"><RichText text={desc} /></div>
        <div class="chs-relic">
          {relic && (
            <>
              <div class="chs-relic-outline" style={{ ...frameStyle(outline, 64, 64), filter: locked ? tint(1, 1, 1, 0.5) : tint(0, 0, 0, 0.5) }} />
              <div class="chs-relic-icon" style={{ ...frameStyle(icon, 64, 64), filter: locked ? tint(0, 0, 0, 0.9) : undefined }} />
              <div class="chs-relic-title"><RichText text={locked ? loc('main_menu_ui', 'CHARACTER_SELECT.lockedRelic.title') : fmt(relic.Title)} /></div>
              <div class="chs-relic-desc" ref={relicRef}><RichText text={locked ? loc('main_menu_ui', 'CHARACTER_SELECT.lockedRelic.description') : fmt(relic.DynamicDescription)} /></div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * NCharacterSelectButton (100 × 154): the portrait masked by char_select_button_mask with its shadow, the gold
 * additive outline pulsing while selected, and the lock over locked ones. hsv (s, v): 0.2 / 0.4 at first, 1 / 1.1
 * selected (at once), 0.2 / 0.8 after leaving a state (0.5 s Expo Out); hover 1.1× with 1 / 1.1 at once.
 */
export function CharacterSelectButton({ c, resolved = c, locked, selected, enabled, onSelect }: { c: any; resolved?: any; locked: boolean; selected: boolean; enabled: boolean; onSelect: () => void }) {
  const [hover, setHover] = useState(false);
  const [touched, setTouched] = useState(false);
  const was = useRef(selected);
  if (was.current !== selected) { if (was.current) queueMicrotask(() => setTouched(true)); was.current = selected; }
  const id = isRandom(c) ? 'random' : String(resolved.Id.Entry).toLowerCase();
  const lit = selected || hover;
  const s = lit ? 1 : 0.2, v = lit ? 1.1 : touched ? 0.8 : 0.4;
  const snap = hover || selected;
  const el = useRef<HTMLDivElement>(null);
  return (
    <div class={'chs-btn' + (selected ? ' selected' : '') + (hover ? ' hover' : '')} ref={el}
      onPointerEnter={() => {
        if (selected || !enabled) return;
        setHover(true);
        playOneShot('event:/sfx/ui/clicks/ui_hover');
        if (locked) {
          const r = el.current!.getBoundingClientRect(), root = el.current!.closest('.stage-root')!.getBoundingClientRect(), k = root.width / 1920;
          setTip(loc('main_menu_ui', 'CHARACTER_SELECT.locked.title'), safe(() => c.GetUnlockText().GetFormattedText(), ''), { kind: 'at', x: (r.left - root.left) / k - 90, y: (r.top - root.top) / k - 180 });
        }
      }}
      onPointerLeave={() => { if (hover) { setHover(false); setTouched(true); } setTip(null); }}
      onPointerUp={(e) => { if (enabled && e.button === 0 && !selected) { setHover(false); setTip(null); onSelect(); } }}>
      <img class="chsb-shadow" src={imageUrl('images/packed/character_select/char_select_button_mask.png') ?? ''} />
      {selected && <img class="chsb-outline" src={imageUrl('images/packed/character_select/char_select_outline.png') ?? ''} style={{ filter: tint(0.94, 0.706, 0.16, 0.85) }} />}
      <div class="chsb-mask" style={{ maskImage: `url(${imageUrl('images/packed/character_select/char_select_button_mask.png')})`, WebkitMaskImage: `url(${imageUrl('images/packed/character_select/char_select_button_mask.png')})` }}>
        <img class="chsb-icon" src={imageUrl(`images/packed/character_select/char_select_${id}${locked ? '_locked' : ''}.png`) ?? ''}
          style={{ filter: `saturate(${s}) brightness(${v})`, transition: snap ? 'none' : `filter .5s ${EXPO_OUT}` }} />
      </div>
      {c instanceof G.RotatingCharacter && <img class={'chsb-rotation' + (selected || hover ? ' active' : '')}
        src={imageUrl('images/ui/main_menu/rotating_character.png') ?? ''} />}
      {locked && <img class="chsb-lock" src={imageUrl('images/packed/character_select/char_select_lock3.png') ?? ''} />}
    </div>
  );
}

/**
 * NAscensionPanel (643, 738)–(1277, 855), fixed at the bottom: the gold arrows (hidden at 0 / max), the ascension
 * flame with the level, and "[gold]title[/gold]\ndescription". AnimIn: alpha 0 → 1 over 0.2 s, 30 px up (0.3 s Back Out).
 */
export function AscensionPanel({ level, max, mode = modes.Standard, onChange }: { level: number; max: number; mode?: number; onChange: (n: number) => void }) {
  const ascension = G.AscensionHelper;
  const text = `[b][gold]${fmt(ascension.GetTitle(level, mode))}[/gold][/b]\n${fmt(ascension.GetDescription(level, mode))}`;
  const numRef = useRef<HTMLDivElement>(null);
  useFit(numRef, `asc|${level}`, 36, 22, (el) => el.scrollWidth <= 64);
  return (
    <div class="chs-asc">
      <div class="chs-asc-bg" style={{ borderImageSource: `url(${imageUrl('images/ui/tiny_nine_patch.png')})` }} />
      {level > 0 && <NGoldArrowButton left size={64} class="chs-arrow left" onClick={() => onChange(level - 1)} />}
      {mode === modes.Blitz
        ? <img class="chs-asc-icon blitz" src={imageUrl('images/packed/character_select/blitz_top_bar_icon.png') ?? ''} />
        : <div class="chs-asc-icon" style={frameStyle(frameByName('ui_atlas', 'top_bar/top_bar_ascension'), 64, 93)} />}
      <div class="chs-asc-level" ref={numRef}>{level}</div>
      <div class="chs-asc-desc"><RichText text={text} /></div>
      {level < max && <NGoldArrowButton size={64} class="chs-arrow right" onClick={() => onChange(level + 1)} />}
    </div>
  );
}
