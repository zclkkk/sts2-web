import { expect, it } from 'vitest';
import { boot } from './helpers';

it('shows every localized Dread rule in the portrait tooltip', () => {
  const G = boot();
  const rules = [1, 2, 3, 4].map(n => new G.LocString().$ctor_LocString('ascension', 'DREAD_RULE_0' + n).GetFormattedText());
  const description = G.AscensionHelper.GetDreadDescription(G.ModelDb.Character(G.Ironclad), false, false);
  for (const rule of rules) expect(description).toContain(rule);
});
