import './fool-combat.css';
import { useEffect, useRef } from 'preact/hooks';
import { $, G, list } from '../game';
import { imageUrl } from '../assets';
import { tint } from '../filters';
import { invalidate } from '../store';
import { loc } from '../i18n';
import { hoverTipsOf, logicalRect, setTip, setTips } from './tooltip';

const art = (name: string) => imageUrl(`images/packed/fool/${name}.png`) ?? undefined;
const melodies = ['Wah', 'Cho', 'Ki'] as const;
type Melody = typeof melodies[number];
const glowSelfModulate = [1, 0, .6, 128 / 255]; // fool_combat_symbol.tscn, Glow.self_modulate
const glow: Record<Melody, [number, number, number, number]> = {
  Wah: [1, 0, .6, 128 / 255], Cho: [0, 72 / 255, 1, 192 / 255], Ki: [1, 119 / 255, 0, 128 / 255],
};
// Centers in fool_combat_ui.tscn, in CardTag order (NFoolCombatUi.GetSymbols).
const slots = [[], [[41, 120]], [[26, 86], [26, 155]], [[14, 65], [41, 120], [14, 173]]];

function beside(el: Element, dx: number) {
  const r = logicalRect(el);
  return r ? { kind: 'at' as const, x: r[0] + dx, y: r[1] } : undefined;
}

function CombatSymbol({ melody, position }: { melody: Melody; position: number[] }) {
  const sprite = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const phase = Math.random() * Math.PI * 2;
    return $.onFrame(() => {
      const t = performance.now() / 1000 + phase;
      if (sprite.current) sprite.current.style.translate = `${2 * Math.sin(t)}px ${2 * Math.sin(t * .7 + 1.3)}px`;
    });
  }, []);
  const key = melody.toUpperCase() + '_MELODY';
  const title = loc('static_hover_tips', key + '.title');
  const show = (e: { currentTarget: HTMLElement }) => setTip(title, loc('static_hover_tips', key + '.description'), beside(e.currentTarget, 100));
  const hide = () => setTip(null);
  const [r, g, b, a] = glow[melody];
  return <span class="fool-melody-art" role="img" tabIndex={0} aria-label={title} data-melody={melody}
    style={{ '--fool-x': position[0] + 'px', '--fool-y': position[1] + 'px' }} onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide}>
    <span ref={sprite} class="fool-melody-sprite">
      <img class="fool-melody-glow" src={art('fool_symbol_glow')} style={{ filter: tint(glowSelfModulate[0] * r, glowSelfModulate[1] * g, glowSelfModulate[2] * b, glowSelfModulate[3] * a) }} alt="" />
      <img src={art('symbol_' + melody.toLowerCase())} alt="" />
    </span>
  </span>;
}

function ArrowSlot({ slot, player, title }: { slot: any; player: any; title: string }) {
  useEffect(() => {
    slot.ArrowStatusUpdated = $.dcombine(slot.ArrowStatusUpdated, invalidate);
    return () => { slot.ArrowStatusUpdated = $.dremove(slot.ArrowStatusUpdated, invalidate); };
  }, [slot]);
  const show = (e: { currentTarget: HTMLElement }) => {
    const tip = G.HoverTipFactory.ForArrow(player, slot.Status === G.ArrowStatus.Away);
    setTips(hoverTipsOf({ HoverTips: [tip] }), beside(e.currentTarget, 50));
  };
  const hide = () => setTip(null);
  return <span class="fool-arrow-slot" role="img" tabIndex={0} aria-label={title}
    data-available={slot.Status === G.ArrowStatus.Retrieved} onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide}>
    <img class="fool-arrow-outline" src={art('arrow_stroke')} alt="" />
    <img class="fool-arrow-fill" src={art('arrow')} alt="" />
  </span>;
}

export function FoolCombatPanel({ player }: { player: any }) {
  const shown = useRef(false);
  const pcs = player.PlayerCombatState;
  useEffect(() => {
    if (!pcs) return;
    pcs.ArrowsChanged = $.dcombine(pcs.ArrowsChanged, invalidate);
    return () => { pcs.ArrowsChanged = $.dremove(pcs.ArrowsChanged, invalidate); };
  }, [pcs]);
  if (!pcs || !player.Creature.CombatState) return null;
  const active = melodies.filter(name => G.MelodyCmd.PlayedThisTurn(player, G.CardTag[name]));
  const arrows = list(pcs.Arrows);
  if (player.Character.Id.Entry === 'FOOL' || active.length || arrows.length) shown.current = true;
  if (!shown.current) return null;
  const arrow = loc('static_hover_tips', 'ARROW.title');
  return <aside class="fool-combat-panel" aria-label={player.Character.Title.GetFormattedText()}>
    <div class="fool-bow-display">
      <img class="fool-bow" src={art('bow')} alt="" />
      {active.map((name, i) => <CombatSymbol key={name} melody={name} position={slots[active.length][i]} />)}
    </div>
    <div class="fool-quiver" role="group" aria-label={`${arrow} ${pcs.AvailableArrowCount} / ${arrows.length}`}>
      {arrows.map(slot => <ArrowSlot key={slot} slot={slot} player={player} title={arrow} />)}
    </div>
  </aside>;
}
