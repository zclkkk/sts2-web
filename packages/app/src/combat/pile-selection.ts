import { $, G, list } from '../game';
import { invalidate, ui } from '../store';
import { GridSelectView, sortDrawPileGrid } from '../ui/grid-selection';

// Default Web controller for choosing cards from a combat pile.
export class CombatPileSelectView extends GridSelectView {
  constructor(private pile: any, prefs: any, private filter: ((card: any) => boolean) | null) {
    super('combatPile', [], prefs);
  }
  private initial = true;
  private subscribed = false;
  private lastFocused: any = null;
  private get acceptsInput() { return this.visible && !this.peeking && ui.overlays.at(-1) === this; }
  focusGrid(root: HTMLElement) {
    const holder = root.querySelectorAll<HTMLElement>('.grid-holder')[Math.max(0, this.cards.indexOf(this.lastFocused))];
    if (holder) { holder.tabIndex = -1; holder.focus({ preventScroll: true }); }
  }
  get confirmEnabled() {
    return this.initial ? this.prefs.MinSelect === 0 : this.prefs.RequireManualConfirmation && this.selected.length >= this.min;
  }
  click(card: any) {
    if (!this.acceptsInput || !this.cards.includes(card)) return;
    this.lastFocused = card;
    this.initial = false;
    super.click(card);
  }
  get min() { return Math.min(this.prefs.MinSelect, this.cards.length); }
  get max() { return Math.min(this.prefs.MaxSelect, this.cards.length); }

  confirm() {
    if (this.acceptsInput && this.confirmEnabled) super.confirm();
  }
  protected complete(cards: any[]) {
    this.unsubscribe();
    super.complete(cards);
  }
  private unsubscribe() {
    if (!this.subscribed) return;
    this.subscribed = false;
    this.pile.ContentsChanged = $.dremove(this.pile.ContentsChanged, this.updateCards);
  }
  AfterOverlayOpened() {
    this.subscribed = true;
    this.pile.ContentsChanged = $.dcombine(this.pile.ContentsChanged, this.updateCards);
    this.updateCards();
    this.initial = true;
  }
  AfterOverlayClosed() {
    this.unsubscribe();
    super.AfterOverlayClosed();
    const room = ui.room;
    queueMicrotask(() => {
      if (ui.room !== room || ui.screen !== 'run' || ui.overlays.length || ui.pauseOpen || ui.mapOpen) return;
      const hand = document.querySelector<HTMLElement>('.combat-ui > .card-layer');
      if (hand) { hand.tabIndex = -1; hand.focus({ preventScroll: true }); }
    });
  }
  private updateCards = () => {
    this.initial = false;
    const cards = list(this.pile.Cards);
    this.cards = this.filter ? cards.filter(this.filter) : cards;
    this.selected = this.selected.filter(card => this.cards.includes(card));
    if (this.selected.length === this.cards.length) return this.complete(this.selected);
    if (this.pile.Type === G.PileType.Draw) sortDrawPileGrid(this.cards);
    invalidate();
  };
}
