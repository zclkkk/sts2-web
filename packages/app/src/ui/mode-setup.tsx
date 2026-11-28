import { useEffect, useRef, useState } from 'preact/hooks';
import { G, GAME_VERSION } from '../game';
import { frameByName, frameStyle, imageUrl } from '../assets';
import { loc, locv } from '../i18n';
import { hsvFilter, tint } from '../filters';
import { playOneShot } from '../audio';
import { RichText } from './richtext';
import { setTip } from './tooltip';
import './mode-setup.css';

const menu = (key: string) => loc('main_menu_ui', key);
const image = (path: string) => imageUrl('images/' + path + '.png') ?? '';

function BlitzBanner() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick(n => n + 1), 250);
    return () => clearInterval(timer);
  }, []);
  const scramble = (start: number) => [0, 1, 2].map(i => '<!0{541#00>'[(tick + 8 * (start + i)) % 11]).join('');
  return <div class="blitz-banner"><span>{scramble(0)}</span> Blitz <span>{scramble(10)}</span></div>;
}

export function ModeHeading({ blitz, openInfo }: { blitz: boolean; openInfo: () => void }) {
  return <>
    {blitz && <BlitzBanner />}
    <div class="mode-construction"><img src={image('ancients/under_construction')} /><RichText text={loc('bestiary', 'UNDER_CONSTRUCTION')} /></div>
    <button type="button" class="mode-info-button" aria-label={menu((blitz ? 'BLITZ' : 'DREAD') + '_DISCLAIMER.title')} onClick={openInfo}>
      <img src={image('packed/character_select/dread_question_mark')} />
    </button>
  </>;
}

export function DreadSetup({ character, display, rotating, showTick, result, disabled, onRotate }: {
  character: any; display: any; rotating: boolean; showTick: boolean; result: any; disabled: boolean; onRotate: (value: boolean) => void;
}) {
  const special = character instanceof G.RotatingCharacter;
  const model = special || rotating ? G.ModelDb.Character(G.RotatingCharacter) : character;
  const stats = G.SaveManager.Instance.Progress.GetStatsForCharacter$ModelId(model.Id);
  const [best, old, version] = G.ProgressSaveManager.ReconcileDreadWinStreakVersion(GAME_VERSION,
    stats?.BestSingleplayerDreadWinStreakThisVersion ?? 0, stats?.BestSingleplayerDreadWinStreakThisVersionTag,
    stats?.BestSingleplayerDreadWinStreakOldVersion ?? 0, stats?.BestSingleplayerDreadWinStreakOldVersionTag);
  const prefix = model instanceof G.RotatingCharacter ? 'DREAD_BEST_ROTATING_STREAK' : 'DREAD_BEST_STREAK';
  const count = result?.WasReset ? result.WinStreakBeforeReset : stats?.CurrentSingleplayerDreadWinStreak ?? 0;
  const color = display.DreadNameColor;
  const title = special ? locv('main_menu_ui', 'DREAD_ROTATION_CHARACTER', { CharacterName: display.ShortTitle.GetFormattedText() }) : display.ShortTitle.GetFormattedText();
  return <>
    <div key={title} class="dread-name" style={{ color: 'rgba(' + [color.R*255, color.G*255, color.B*255, color.A].join(',') + ')' }}>{title.toLocaleUpperCase()}</div>
    {special && <img class="dread-rotation-large" src={image('ui/main_menu/rotating_character')} />}
    {(!showTick || !rotating || result?.WasReset) && count > 0 && <DreadChain count={count} result={result} />}
    {showTick && <button type="button" class="dread-rotation" role="checkbox" aria-checked={rotating} disabled={disabled}
      onPointerEnter={() => setTip(loc('static_hover_tips', 'DREAD_ROTATION.title'), loc('static_hover_tips', 'DREAD_ROTATION.description'), { kind: 'at', x: 1158, y: 780 })}
      onPointerLeave={() => setTip(null)} onClick={() => { playOneShot('event:/sfx/ui/clicks/ui_click'); setTip(null); onRotate(!rotating); }}>
      <span style={frameStyle(frameByName('ui_atlas', 'checkbox_' + (rotating ? 'ticked' : 'unticked')), 48, 48)} />
      <img src={image('ui/main_menu/rotating_character')} /><RichText text={menu('DREAD_ROTATION_TICKBOX')} />
    </button>}
    <div class="dread-records">
      {best > 0 && <><span>{menu(prefix)}</span><b>{best}</b></>}
      {old > best && <><span>{locv('main_menu_ui', prefix + '_OLD', { Version: version })}</span><b>{old}</b></>}
    </div>
  </>;
}

function DreadChain({ count, result }: { count: number; result: any }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
    if (!result?.WasReset) return;
    const t = setTimeout(() => setBroken(true), 500 + Math.min(5,count) * 180);
    return () => clearTimeout(t);
  }, [result, count]);
  return <div class={'dread-chain' + (broken ? ' broken' : result?.WinStreakIncrease ? ' gained' : '')} aria-label={String(count)}
    style={{ width:count * 70, filter:tint(.353,1,.918,.8) }}>
    {Array.from({ length:count }, (_,i) => <span key={i} style={{left:i*70-25, '--break-x':(i % 2 ? 1 : -1)*(200+(i*17)%100)+'px', '--break-y':(i%3-1)*180+'px'}}>
      <img src={image(broken ? 'ui/chain_break_' + (1+i%4) : 'ui/chain_link')} style={{animationDelay:-i*.4+'s'}} />
    </span>)}
  </div>;
}

export function ModeInfo({ mode, delayed, close }: { mode: string; delayed: boolean; close: () => void }) {
  const dread = mode === 'dread', key = mode.toUpperCase() + '_DISCLAIMER';
  const confirm = useRef<HTMLButtonElement>(null);
  const [closing, setClosing] = useState(false);
  const finish = () => {
    if (!closing) {
      G.SaveManager.Instance.MarkFtueAsComplete(mode + '_disclaimer');
      setClosing(true);
    }
  };
  useEffect(() => { confirm.current?.focus({ preventScroll: true }); return () => setTip(null); }, []);
  const column = (first: number) => <div class={'dread-asc-list ' + (first === 1 ? 'left' : 'right')}>
    {Array.from({ length: 5 }, (_, i) => {
      const level = 'LEVEL_' + String(first+i).padStart(2,'0');
      return <div key={level} style={{ '--appear': ((first === 1 ? 1 : 2.5) + i*.2) + 's' }}><strong>{loc('ascension', level + '.title')}</strong><RichText text={loc('ascension', level + '.description')} /></div>;
    })}
  </div>;
  const rules = Object.fromEntries([1,2,3,4].map(n => ['rule'+n, loc('ascension',`DREAD_RULE_0${n}`)]));
  return <div class={'mode-disclaimer' + (delayed ? ' first' : '') + (closing ? ' closing' : '')}
    onAnimationEnd={ev => { if (ev.target === ev.currentTarget && closing) close(); }} role="dialog" aria-modal="true" aria-label={menu(key + '.title')}>
    <div class="mode-paper">
      <img class="mode-paper-bg" src={image('ui/reward_screen/reward_panel')} style={{ filter: dread ? hsvFilter(.75,.1,1) : hsvFilter(.034,1,1) }} />
      <div class="mode-paper-text"><strong>{menu(key+'.title')}</strong><div><RichText text={dread ? locv('main_menu_ui',key+'.description',rules) : menu(key+'.description')} /></div></div>
      {dread && <>{column(1)}{column(6)}</>}
      <button ref={confirm} type="button" data-esc class="mode-info-confirm" onClick={finish}>
        <img src={image('ui/reward_screen/reward_skip_button')} style={{ filter: hsvFilter(.48,1.5,.8) }} /><span>{menu(key+'.confirmButton')}</span>
      </button>
    </div>
  </div>;
}
