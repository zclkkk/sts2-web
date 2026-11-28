import { G, N, list } from '../game';
import { openCardsView } from '../ui/pause';
import { CombatPileSelectView } from '../combat/pile-selection';
import { GridSelectView } from '../ui/grid-selection';
import { pushOverlay } from '../store';

N('Screens.NSimpleCardsViewScreen').ShowScreen = (cards: any, infoText: any) => {
  if (G.TestMode.IsOn) return null;
  const screen = { kind: 'results' as const, results: list(cards), info: infoText.GetFormattedText() };
  openCardsView(screen);
  return screen;
};
const SC = (n: string) => N('Screens.CardSelection.' + n);
SC('NCombatPileCardSelectScreen').Create = (pile: any, prefs: any, filter: any) => new CombatPileSelectView(pile, prefs, filter);
SC('NSimpleCardSelectScreen').Create = (cards: any, prefs: any) => {
  const l = list(cards);
  const v = new GridSelectView('simple', l.map((c: any) => c.Card ?? c), prefs);
  if (l.some((c: any) => c.Card)) v.results = l;
  return v;
};
SC('NDeckCardSelectScreen').Create = (cards: any, prefs: any) => new GridSelectView('deck', list(cards), prefs);
SC('NDeckUpgradeSelectScreen').ShowScreen = (cards: any, prefs: any) => { const v = new GridSelectView('upgrade', list(cards), prefs); pushOverlay(v); return v; };
SC('NDeckTransformSelectScreen').ShowScreen = (cards: any, toTransformation: any, prefs: any) => {
  const v = new GridSelectView('transform', list(cards), prefs);
  v.toTransformation = (c: any) => (typeof toTransformation === 'function' ? toTransformation(c) : toTransformation?.Invoke?.(c));
  pushOverlay(v);
  return v;
};
SC('NDeckEnchantSelectScreen').ShowScreen = (cards: any, enchantment: any, amount: number, prefs: any) => {
  const v = new GridSelectView('enchant', list(cards), prefs);
  v.enchantment = enchantment; v.enchantAmount = amount;
  pushOverlay(v);
  return v;
};
