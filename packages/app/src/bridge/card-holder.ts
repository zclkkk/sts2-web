import { $, N } from '../game';

const NCard = N('Cards.NCard');
const NCardHolder = N('Cards.Holders.NCardHolder');

/** A holder for a picked card: its node starts where the card is on screen (the pick flies from there to the deck). */
export function holderFor(card: any, el: Element | null) {
  const node = NCard.Create(card);
  const h = $.dummy(NCardHolder); h.$_CardNode = node;
  const st = document.querySelector('.stage-root');
  if (node && el && st) {
    const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(), k = 1920 / sr.width;
    node.Position = new $.Vector2((r.left + r.width / 2 - sr.left) * k, (r.top + r.height / 2 - sr.top) * k);
    node.Scale = new $.Vector2((r.width * k) / 300, (r.width * k) / 300);
  }
  return h;
}
