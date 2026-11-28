import { useMemo, useState } from 'preact/hooks';
import { G, N, list } from '../game';
import { frameByName, frameUrl, imageUrl } from '../assets';
import { invalidate } from '../store';
import { loc, locv } from '../i18n';
import { view } from '../view';
import { FloorTipPanel, floorTipData } from './history';
import { setTip } from './tooltip';
import { CircleFrames } from './map';
import './blitz-route.css';

const legends: Record<string, string> = { Unknown: 'UNKNOWN', Shop: 'MERCHANT', Monster: 'ENEMY', Elite: 'ELITE', Treasure: 'TREASURE', RestSite: 'REST', Ancient: 'ANCIENT', Boss: 'BOSS' };
const icons: Record<string, string> = { Unknown: 'unknown', Shop: 'shop', Monster: 'monster', Elite: 'elite', Treasure: 'chest', RestSite: 'rest' };
const sprite = (atlas: string, icon: string) => frameUrl(frameByName(atlas, icon), invalidate) ?? '';

/** NBlitzTopBarMap shares the run's ordered points and room history with the map screen. */
export function BlitzRoute({ run, character, left, right }: { run: any; character: string; left: number; right: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const map = run.Map;
  const points = useMemo(() => map instanceof G.BlitzActMap ? list(map.GetMapPoints()) : [], [map]);
  const dots = useMemo(() => points.slice(1).flatMap((_, i) => [22, 44, 66].map(dx => ({
    x: i * 70 + 20 + dx + Math.random() * 6 - 3, y: 40 + Math.random() * 6 - 3,
    angle: 90 + Math.random() * 12 - 6, flip: Math.random() < .5 ? -1 : 1,
  }))), [points]);
  if (!points.length) return null;
  const width = 70 * points.length - 35;
  const x = Math.max(left, 960 - width / 2);
  const scale = Math.min(1, (right - x) / width);
  const pending = N('NRun').Instance?.GlobalUi.TopBar.BlitzMap?.destination;
  const current = pending ?? run.CurrentMapCoord ?? map.StartingMapPoint.coord;
  const entries = list(list(run.MapPointHistory)[run.CurrentActIndex] ?? []);
  const currentIndex = points.findIndex(p => p.coord.row === current.row && p.coord.col === current.col);
  const focus = (i: number) => {
    setHover(i);
    if (entries[points[i].coord.row] && i !== currentIndex) { setTip(null); return; }
    const type = G.MapPointType[points[i].PointType];
    const key = 'LEGEND_' + legends[type] + '.hoverTip.';
    const boss = type === 'Boss' ? '\n\n' + locv('static_hover_tips', 'BOSS.description', { BossName: run.Act.BossEncounter.Title.GetFormattedText() }) : '';
    setTip(loc('map', key + 'title'), loc('map', key + 'description') + boss,
      { kind: 'at', x: x + (70 * i + 20) * scale - 180, y: 40 + 20 * scale + 20 - view.oy });
  };
  const blur = () => { setHover(null); setTip(null); };
  const entry = hover !== null && hover !== currentIndex && entries[points[hover]?.coord.row];
  return <>
    <div class="blitz-route" aria-label={loc('main_menu_ui','BLITZ.title')} style={{ left: x, width, top: 40 * (1-scale), transform: 'scale(' + scale + ')' }}>
      {dots.map((dot, i) => <img key={i} class="blitz-dot" src={sprite('compressed_atlas','map_dot')} style={{ left:dot.x-8, top:dot.y-8, transform:'rotate('+dot.angle+'deg) scaleX('+dot.flip+')' }} />)}
      {points.map((p,i) => {
        const type = G.MapPointType[p.PointType], boss = type === 'Boss', special = boss || type === 'Ancient';
        const model = special ? (boss ? run.Act.BossEncounter : run.Act.Ancient).Id : null;
        const revealed = type === 'Unknown' && entries[p.coord.row]?.Rooms?.[0];
        const baseIcon = revealed ? icons[G.RoomType[revealed.RoomType]] : icons[type];
        const icon = special ? imageUrl(G.ImageHelper.GetRoomIconPath(p.PointType,boss ? G.RoomType.Boss : G.RoomType.Event,model))
          : sprite('ui_atlas','map/icons/map_' + (revealed ? 'unknown_' : '') + baseIcon);
        const outline = special ? imageUrl(G.ImageHelper.GetRoomIconOutlinePath(p.PointType,boss ? G.RoomType.Boss : G.RoomType.Event,model))
          : sprite('compressed_atlas','map_'+baseIcon+'_outline');
        return <button key={i} class={'blitz-point' + (special ? ' special' : '')} style={{ left:i*70 }} aria-current={i === currentIndex ? 'step' : undefined}
          aria-label={loc('map',`LEGEND_${legends[type]}.hoverTip.title`)} onPointerEnter={() => focus(i)} onPointerLeave={blur} onClick={() => focus(i)} onFocus={() => focus(i)} onBlur={blur}>
          {outline && <img class="outline" src={outline} />}{icon && <img src={icon} />}
          {i === currentIndex && <><img key={i} class="blitz-marker" src={imageUrl('images/packed/map/icons/map_marker_'+character+'.png') ?? ''} />
            {pending && <span class="mp-circle play"><CircleFrames play /></span>}</>}
        </button>;
      })}
    </div>
    {entry && hover !== null && <FloorTipPanel d={floorTipData(entry, points[hover].coord.row + 1 + list(run.MapPointHistory).slice(0,run.CurrentActIndex).reduce((n, a) => n + list(a).length,0),run.Players[0].NetId)} cell={[x + hover*70*scale,80]} w={40*scale} />}
  </>;
}
