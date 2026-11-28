import { useLayoutEffect, useRef } from 'preact/hooks';
import { $ } from '../game';
import { imageUrl } from '../assets';
import type { CardNodeView } from '../combat/card';

// The original GradientTexture1D has a middle stop at 0.54864866. SVG tables
// space their entries uniformly, so sample that same gradient before applying it.
const stops = [[0, .05194843, .03742121], [.54864866, .37951225, .5067887], [1, 1, .31709385]];
const channel = (index: number) => Array.from({ length: 256 }, (_, i) => {
  const t = i / 255, [a, b] = t < stops[1][0] ? stops : stops.slice(1);
  return (a[index] + (b[index] - a[index]) * (t - a[0]) / (b[0] - a[0])).toFixed(5);
}).join(' ');
const red = channel(1), blue = channel(2);

// vfx_card_exhaust_dissolve_shader: sample the repeating red channel over the
// 512-square viewport, recolor its leading edge and preserve the original card alpha.
export function ExhaustFilter({ card }: { card: CardNodeView }) {
  const state = card.exhaust!;
  const cut = useRef<SVGFEFuncAElement>(null), band = useRef<SVGFEFuncRElement>(null);
  useLayoutEffect(() => {
    const paint = () => {
      cut.current?.setAttribute('intercept', String(1 - state.threshold * 1024));
      band.current?.setAttribute('intercept', String(-state.threshold / .2));
    };
    paint();
    return $.onFrame(paint);
  }, [state]);
  const left = -256, top = -256, offset = Math.round(state.offset * 512);
  const tex = imageUrl('images/vfx/ui/card/exhaust/ui_card_exhaust_erosion.png') ?? '';
  return <svg width="0" height="0" aria-hidden="true"><defs>
    <filter id={'card-exhaust-' + card.id} filterUnits="userSpaceOnUse" x={left} y={top} width="512" height="512" color-interpolation-filters="sRGB">
      <feImage href={tex} x={left - offset} y={top} width="512" height="512" preserveAspectRatio="none" result="tile" />
      <feImage href={tex} x={left + 512 - offset} y={top} width="512" height="512" preserveAspectRatio="none" />
      <feMerge result="noise"><feMergeNode in="tile" /><feMergeNode /></feMerge>
      <feColorMatrix in="noise" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" />
      <feComponentTransfer result="mask"><feFuncA ref={cut} type="linear" slope="1024" /></feComponentTransfer>
      <feComponentTransfer in="noise"><feFuncR ref={band} type="linear" slope="5" /></feComponentTransfer>
      <feColorMatrix values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  -1 0 0 0 1" />
      <feComponentTransfer><feFuncR type="table" tableValues={red} /><feFuncG type="linear" slope="0" /><feFuncB type="table" tableValues={blue} /></feComponentTransfer>
      <feComposite in2="SourceGraphic" operator="atop" />
      <feComposite in2="mask" operator="in" />
    </filter>
  </defs></svg>;
}
