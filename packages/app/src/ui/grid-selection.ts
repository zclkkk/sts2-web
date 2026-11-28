import { $, G } from '../game';
import { hideBackstop, invalidate, popOverlay, showBackstop } from '../store';

/**
 * NCardGridSelectionScreen and its screens: NSimpleCardSelectScreen (simple), NDeckCardSelectScreen (deck),
 * NDeckUpgradeSelectScreen (upgrade), NDeckTransformSelectScreen (transform), NDeckEnchantSelectScreen (enchant).
 * Picks toggle the cyan highlight; the deck screens open their preview at MaxSelect (or from Confirm).
 */
export type GridKind = 'combatPile' | 'simple' | 'deck' | 'upgrade' | 'transform' | 'enchant';
export class GridSelectView {
  kind = 'grid';
  selected: any[] = [];
  preview = false;
  visible = true;
  peeking = false;
  showUpgrades = false;
  results: any[] | null = null;
  enchantment: any = null; enchantAmount = 0;
  toTransformation: ((c: any) => any) | null = null;
  protected done = new $.TaskCompletionSource();
  focusGrid?(element: HTMLElement): void;
  constructor(public grid: GridKind, public cards: any[], public prefs: any) {}
  get UseSharedBackstop() { return true; }
  get min() { return this.prefs.MinSelect; }
  get max() { return this.prefs.MaxSelect; }
  get cancelable() { return !!this.prefs.Cancelable; }
  get prompt() {
    try { return this.prefs.Prompt.GetFormattedText(); } catch { return ''; }
  }
  get single() { return this.max === 1; }
  CardsSelected() { return this.done.Task; }
  /** Confirm (bottom right): NSimpleCardSelectScreen's own rule, or the deck screens' "choose between min and max". */
  get confirmEnabled() {
    if (this.preview) return false;
    if (this.grid === 'simple') return (this.prefs.RequireManualConfirmation && this.selected.length >= this.min) || (this.min === 0 && this.selected.length === 0);
    if (this.grid === 'upgrade') return false;
    return this.min !== this.max && this.selected.length >= this.min;
  }
  click(card: any) {
    if (this.preview || this.peeking) return;
    const has = this.selected.includes(card);
    if (this.grid === 'simple' || this.grid === 'combatPile') {
      if (has) this.selected = this.selected.filter((c) => c !== card);
      else {
        if (this.selected.length < this.max) this.selected = [...this.selected, card];
        if (!this.prefs.RequireManualConfirmation && this.selected.length >= this.max) return this.complete(this.selected);
      }
    } else if (has) this.selected = this.selected.filter((c) => c !== card);
    else {
      this.selected = [...this.selected, card];
      if (this.grid === 'upgrade' ? this.single || this.selected.length === this.max : this.selected.length === this.max) this.openPreview();
    }
    invalidate();
  }
  confirm() {
    if (this.grid === 'simple' || this.grid === 'combatPile') return this.complete(this.selected);
    if (this.grid === 'transform' && !this.prefs.RequireManualConfirmation && this.selected.length >= this.min) return this.complete(this.selected);
    this.openPreview();
  }
  openPreview() { this.preview = true; invalidate(); }
  cancelPreview() { this.preview = false; this.selected = []; invalidate(); }
  confirmPreview() {
    // Deck and transformation previews accept a deliberately empty selection when MinSelect is zero.
    const minimum = this.grid === 'deck' || this.grid === 'transform' ? this.min : Math.max(this.min, 1);
    if (this.selected.length >= minimum) this.complete(this.selected);
  }
  close() { this.complete([]); }
  protected complete(cards: any[]) { this.done.TrySetResult(cards); popOverlay(this); }
  togglePeek() {
    this.peeking = !this.peeking;
    if (this.peeking) hideBackstop(); else showBackstop();
    invalidate();
  }
  get peekEnabled() { return this.visible && G.CombatManager.Instance.IsInProgress; }
  AfterOverlayShown() { this.visible = true; invalidate(); }
  AfterOverlayHidden() { this.visible = false; invalidate(); }
  AfterOverlayClosed() { this.peeking = false; this.done.TrySetCanceled(); }
}

// NCardGrid.SetCards uses rarity, then localized title, then model id for the draw pile.
export function sortDrawPileGrid(cards: any[], tieBreak = (a: any, b: any) => a.Id.CompareTo(b.Id)) {
  const rarity = (card: any) => {
    const r = card.Rarity;
    if (r <= G.CardRarity.Ancient) return r;
    return 6 + ['Status', 'Curse', 'Event', 'Quest', 'Token'].indexOf(G.CardRarity[r]);
  };
  const collator = new Intl.Collator(G.LocManager.Instance.CultureInfo.Name || undefined);
  return cards.sort((a, b) => rarity(a) - rarity(b) || collator.compare(a.Title, b.Title) || tieBreak(a, b));
}
