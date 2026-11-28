// Statistics for completed runs and discoveries in the active profile.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useRef, useState } from 'preact/hooks';
import { G, list } from '../game';
import { leaveScreen } from '../store';
import { imageUrl, frameByName, frameStyle } from '../assets';
import { loc, locv } from '../i18n';
import { useFit } from './card';
import { RichText } from './richtext';
import { setTip, logicalRect } from './tooltip';
import { BackButton } from './buttons';
import { safe, fmt, EXPO_OUT, hoverSfx, clickSfx, useScroller } from './comp-shared';
import { fracX } from '../view';

const ratio = (a: number, b: number) => fmt(safe(() => G.StringHelper.RatioFormat$Int32_Int32(a, b), `${a}/${b}`));
const time = (s: number) => safe(() => G.TimeFormatting.Format(s), String(s));
const s = (k: string, v: Record<string, any>) => locv('stats_screen', k, v);
const CHAR_COLORS: Record<string, string> = {
  IRONCLAD: '#FF5555', SILENT: '#7FFF00', REGENT: '#FFA518', NECROBINDER: '#EE82EE', DEFECT: '#87CEEB',
};

export function Stats() {
  const sc = useScroller();
  const sm = G.SaveManager.Instance, p = sm.Progress;
  const tipPlay = { title: loc('stats_screen', 'TIP_PLAYTIME.header'), body: loc('stats_screen', 'TIP_PLAYTIME.description') };
  const overall: [string, string, string?, { title: string; body: string }?][] = [
    ['stats_clock', s('ENTRY_PLAYTIME.top', { Playtime: time(p.TotalPlaytime) }), p.Wins > 0 ? s('ENTRY_PLAYTIME.bottom', { FastestWin: time(p.FastestVictory) }) : undefined, tipPlay],
    ['stats_swords', s('ENTRY_WIN_LOSS.bottom', { Wins: p.Wins, Losses: p.Losses })],
    ['stats_chain', s('ENTRY_STREAK.top', { Amount: p.BestWinStreak })],
    ['stats_monsters', s('ENTRY_MONSTER.top', { Amount: fmt(safe(() => G.StringHelper.Radix(sm.GetTotalKills()), '0')) }), s('ENTRY_MONSTER.bottom', { Amount: ratio(safe(() => p.EnemyStats.Count, 0), list(G.ModelDb.Monsters).length) })],
    ['stats_cards', s('ENTRY_CARDS.bottom', { Amount: ratio(list(p.DiscoveredCards).length, list(G.ModelDb.AllCards).length) })],
    ['stats_chest', s('ENTRY_RELIC.bottom', { Amount: ratio(list(p.DiscoveredRelics).length, list(G.ModelDb.AllRelics).length) })],
    ['stats_potions_seen', s('ENTRY_POTION.bottom', { Amount: ratio(list(p.DiscoveredPotions).length, list(G.ModelDb.AllPotions).length) })],
    ['stats_questionmark', s('ENTRY_EVENTS.bottom', { Amount: ratio(list(p.DiscoveredEvents).length, list(G.ModelDb.AllEvents).length) })],
  ];
  const chars = list(G.ModelDb.AllCharacters).flatMap((c) => {
    const cs = p.CharacterStats.GetValueOrDefault(c.Id);
    return cs?.TotalWins || cs?.TotalLosses ? [{ c, cs }] : [];
  });
  return (
    <div class="screen stats-screen fade-in">
      <div class="stats-grid" {...sc.handlers}>
        <div class="stats-inner" ref={sc.inner} style={sc.innerStyle}>
          <div class="stats-header">{loc('main_menu_ui', 'STATISTICS.OVERALL.title')}</div>
          <div class="stats-overall">{overall.map(([icon, top, bottom, tip]) => <StatEntry icon={icon} top={top} bottom={bottom} tip={tip} />)}</div>
          <div class="stats-spacer" />
          <div class="stats-header">{loc('main_menu_ui', 'STATISTICS.title')}</div>
          <div class="stats-chars">
            {chars.map(({ c, cs }) => (
              <div class="stats-char">
                <div class="stats-char-head">
                  <img src={imageUrl(`images/ui/top_panel/character_icon_${String(c.Id.Entry).toLowerCase()}.png`) ?? ''} />
                  <span style={{ color: CHAR_COLORS[c.Id.Entry] }}>{safe(() => c.Title.GetRawText(), fmt(c.Title))}</span>
                </div>
                <StatEntry icon="stats_clock" top={s('ENTRY_CHAR_PLAYTIME.top', { Playtime: time(cs.Playtime) })} bottom={cs.FastestWinTime >= 0 ? s('ENTRY_CHAR_PLAYTIME.bottom', { FastestWin: time(cs.FastestWinTime) }) : undefined} />
                <StatEntry icon="stats_swords" top={s('ENTRY_CHAR_WIN_LOSS.bottom', { Wins: cs.TotalWins, Losses: cs.TotalLosses })} />
                <StatEntry icon="stats_chain" top={s('ENTRY_CHAR_STREAK.top', { Amount: cs.CurrentWinStreak })} bottom={s('ENTRY_CHAR_STREAK.bottom', { Amount: cs.BestWinStreak })} />
              </div>
            ))}
          </div>
        </div>
        {sc.scrollbar(1527, 217, 48, 800)}
      </div>
      <BackButton enabled onClick={() => { setTip(null); leaveScreen(); }} />
    </div>
  );
}

/**
 * NStatEntry (500 wide): the stats_screen_atlas icon (80 × 72 box, keep aspect) and one or two Kreon 28 labels
 * (auto-shrunk onto one line, 20 px overlap); an empty label is hidden. Hover 1.05 over 0.05 s (no sound).
 */
function StatEntry({ icon, top, bottom, tip }: { icon: string; top: string; bottom?: string; tip?: { title: string; body: string } }) {
  const [hot, setHot] = useState(false);
  const labels = [top, bottom].filter((t): t is string => !!t);
  const f = frameByName('stats_screen_atlas', icon);
  const box = labels.length > 1 ? 76 : 72;
  const k = f ? Math.min(80 / f.sw, box / f.sh) : 1;
  return (
    <div class="stat-entry2" style={{ height: `${labels.length > 1 ? 92 : 88}px`, scale: hot ? '1.05' : '1', transition: hot ? 'scale .05s linear' : `scale .5s ${EXPO_OUT}` }}
      onPointerEnter={(e) => {
        setHot(true);
        const r = logicalRect(e.currentTarget as Element);
        if (tip && r) setTip(tip.title, tip.body, { kind: 'at', x: r[0] < fracX(0.4) ? r[0] - 392 : r[0] + 532, y: r[1] });
      }}
      onPointerLeave={() => { setHot(false); if (tip) setTip(null); }}>
      <div class="se-icon"><div style={f ? frameStyle(f, f.sw * k, f.sh * k) : {}} /></div>
      <div class="se-labels">{labels.map((t) => <FitLabel text={t} />)}</div>
    </div>
  );
}
function FitLabel({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFit(ref, `se|${text}`, 28, 12, (el) => (el.firstChild as HTMLElement).offsetWidth <= 404);
  return <div class="se-label" ref={ref}><RichText text={text} /></div>;
}

/** ui/share_button.tscn with NShareStatsButton: visible, does nothing; the card_unplayable badge sits over it. */
export function ShareButton({ inert, label = 'Share', badge = 102 }: { inert?: boolean; label?: string; badge?: number }) {
  const [st, setSt] = useState<'' | 'hover' | 'press'>('');
  return (
    <div class="share-btn"
      onPointerEnter={() => { if (inert) return; setSt('hover'); hoverSfx(); }} onPointerLeave={() => setSt('')}
      onPointerDown={(e) => { if (!inert && e.button === 0) { setSt('press'); clickSfx(); } }} onPointerUp={() => setSt(st ? 'hover' : '')}>
      <div class="share-visuals" style={{ scale: st === 'hover' ? '1.05' : st === 'press' ? '0.95' : '1' }}>
        <div style={{ ...frameStyle(frameByName('stats_screen_atlas', 'share_stats'), 64, 64), position: 'absolute', left: '11px', top: 0 }} />
        <div class="share-label">{label}</div>
      </div>
      <div class="share-badge" style={{ ...frameStyle(frameByName('ui_atlas', 'card/card_unplayable_icon'), badge, badge), left: `${86 - badge / 2}px`, top: `${32 - badge / 2}px` }} />
    </div>
  );
}
