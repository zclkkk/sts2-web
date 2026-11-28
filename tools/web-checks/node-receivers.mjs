// Observe descriptors without calling rule methods. In particular, reading an untouched stub getter
// would fabricate its own child. Record that stub instead of walking an imaginary scene tree.
import { startRun, toCharSelect, embark, finishStartingRoom } from '../e2e/start.mjs';
import { advanceBlitzFight } from '../e2e/pile-input.mjs';

export function readDescriptors({ contracts, core }) {
  return import(core + '/rt/index.ts').then(rt => {
    const result = {};
    for (const [key, c] of Object.entries(contracts)) {
      let obj = rt.stubOf(c.owner);
      if (!c.isStatic) obj = obj?.prototype;
      while (obj) {
        const desc = Object.getOwnPropertyDescriptor(obj, c.name);
        if (desc) {
          const fn = desc.get ?? desc.value;
          if (typeof fn === 'function') result[key] = fn.toString();
          break;
        }
        obj = Object.getPrototypeOf(obj);
      }
    }
    return result;
  });
}

function inspect({ contracts, bases, originals, nativeUses }) {
  const { $ } = window.G;
  const prefix = 'MegaCrit.Sts2.Core.Nodes.';
  const nodeType = /^MegaCrit\.Sts2\.Core\.Nodes\./i;
  const members = new Map(), observations = [], receivers = [], roots = {}, enums = {};
  const seen = new WeakMap();
  for (const [key, c] of Object.entries(contracts)) {
    if (!members.has(c.owner)) members.set(c.owner, []);
    members.get(c.owner).push([key, c]);
    if (c.enumValue != null) enums[key] = $.stubOf(c.owner)?.[c.name] ?? null;
  }
  function descriptor(obj, name) {
    for (let p = obj; p; p = Object.getPrototypeOf(p)) {
      const desc = Object.getOwnPropertyDescriptor(p, name);
      if (desc) return desc;
    }
  }
  const nativeNodes = new Set(['Godot.Node', 'Godot.Node2D', 'Godot.Control', 'Godot.CanvasItem']);
  function implementation(desc, c, key, obj) {
    const fn = desc?.get ?? desc?.value;
    if (!desc || (c.kind === 'Method' && typeof fn !== 'function')) return 'missing';
    if (typeof fn !== 'function') return 'bound';
    const body = Function.prototype.toString.call(fn);
    if (body === originals[key]) return desc.get && obj['$_' + c.name] !== undefined ? 'stored' : 'stub';
    if (c.kind === 'Method' && /\{\s*\}$/.test(body)) return 'empty';
    if (c.kind === 'Method' && /\{\s*return [\w$.]+\.CompletedTask;?\s*\}$/.test(body)) return 'completed-only';
    return 'bound';
  }
  const nativeByType = new Map(), helperMethods = new Map();
  for (const use of nativeUses) {
    if (!nativeByType.has(use.receiverType)) nativeByType.set(use.receiverType, []);
    nativeByType.get(use.receiverType).push(use);
    if (use.file.endsWith('/GodotTreeExtensions.cs') && use.owner.startsWith('Godot.')) {
      if (!helperMethods.has(use.caller)) helperMethods.set(use.caller, []);
      helperMethods.get(use.caller).push(use);
    }
  }
  function nativeChecks(obj, lineage, path) {
    const uses = [];
    for (const type of lineage) for (const site of nativeByType.get(type) ?? []) {
      if (type.startsWith('Godot.')) {
        // Generic Control/Node sites on an unrelated object are not evidence for this chain.
        const trail = site.receiver.replaceAll(' ? ', ' ').split(' . ');
        const leaf = trail.at(-1).replace(/ \( \)$/, '()');
        const parts = path.split('.');
        if (parts.at(-1) !== leaf) continue;
        if (leaf.endsWith('()') && trail.length > 1 && parts.at(-2)?.toLowerCase() !== trail.at(-2).toLowerCase()) continue;
      }
      let methods = [site.method];
      if (!site.owner.startsWith('Godot.')) {
        const arg = site.method === 'AddSiblingSafely' ? 'sibling' :
          ['QueueFreeSafely', 'QueueFreeSafelyNoPool', 'FreeChildren', 'MoveToFrontSafely'].includes(site.method) ? 'node' : 'parent';
        methods = (helperMethods.get(site.method) ?? []).filter(u => u.receiver === arg).map(u => u.method);
      }
      uses.push({ file: site.file, line: site.line, call: site.method,
        missing: [...new Set(methods.filter(n => typeof obj[n] !== 'function'))].sort() });
    }
    return uses;
  }
  function observe(obj, type, path) {
    if (!obj || typeof obj !== 'object') return;
    let paths = seen.get(obj);
    if (!paths) seen.set(obj, paths = new Map());
    if (paths.has(type)) {
      receivers.push({ path, type, alias: paths.get(type) });
      return;
    }
    paths.set(type, path);
    const lineage = [type, ...(bases[type] ?? [])], cls = lineage.map(t => $.stubOf(t)).find(t => typeof t === 'function');
    const record = { path, type, actual: obj.constructor?.name, match: cls ? obj instanceof cls : null,
      checkedBase: cls?.$fullName, missingNodeMethods: [] };
    if (lineage.some(t => nativeNodes.has(t))) {
      record.missingNodeMethods = ['GetParent', 'AddChild', 'IsNodeReady', 'IsInsideTree'].filter(n => typeof obj[n] !== 'function');
    }
    record.nativeUses = nativeChecks(obj, lineage, path);
    receivers.push(record);
    for (const owner of lineage) for (const [key, c] of members.get(owner) ?? []) {
      if (c.isStatic) continue;
      const desc = descriptor(obj, c.name);
      const status = implementation(desc, c, key, obj);
      const row = { path, key, status, actual: record.actual };
      observations.push(row);
      if (!['bound','stored'].includes(status) || c.kind === 'Method') continue;
      const resultType = c.result?.replaceAll('?', '');
      const itemType = resultType?.match(/^System\.Collections\.Generic\.\w+<([\w.]+)>$/)?.[1];
      const element = itemType && nodeType.test(itemType) ? itemType : null;
      if (!element && !nodeType.test(resultType ?? '') && !nativeNodes.has(resultType)) continue;
      try {
        const value = obj[c.name], branch = path + '.' + c.name;
        if (element) {
          for (const [i, child] of Array.from($.iter(value ?? [])).entries()) observe(child, element, branch + '[' + i + ']');
        } else observe(value, resultType, branch);
      } catch (err) { row.status = 'getter-threw'; row.error = String(err); }
    }
    // FoulPotion.ShowPotionVfx passes this parent into GodotTreeExtensions.AddChildSafely.
    if (type === prefix + 'Rooms.NMerchantButton' && typeof obj.GetParent === 'function')
      observe(obj.GetParent(), 'Godot.Node', path + '.GetParent()');
  }
  for (const [key, c] of Object.entries(contracts)) {
    if (!c.isStatic) continue;
    const cls = $.stubOf(c.owner);
    if (cls) observations.push({ path: c.owner.slice(prefix.length), key, actual: cls.name,
      status: implementation(descriptor(cls, c.name), c, key, cls) });
    if (!['Instance', 'InstanceOrNull'].includes(c.name)) continue;
    const root = c.owner.slice(prefix.length) + '.' + c.name;
    const value = $.stubOf(c.owner)?.[c.name];
    roots[root] = value?.constructor?.name ?? null;
    observe(value, c.owner, root);
  }
  if (window.ui.room?.kind === 'event' && window.ui.room?.custom?.constructor?.name === 'FakeMerchantView') observe(window.ui.room.custom, prefix + 'Events.Custom.NFakeMerchant', 'event.Node');
  const combat = window.ui.room;
  if (combat?.kind === 'combat') {
    for (const [i, creature] of combat.CreatureNodes.entries()) {
      observe(creature, prefix + 'Combat.NCreature', 'combat.CreatureNodes[' + i + ']');
      const model = creature.Entity?.Monster;
      if (model instanceof window.G.Rocket || model instanceof window.G.Crusher) {
        // Both translated getters resolve the named boss child and cache it on the model.
        observe(model.Background, prefix + 'Vfx.Backgrounds.NKaiserCrabBossBackground', model.constructor.name + '.Background');
      }
    }
    const player = window.G.RunManager.Instance.State.Players[0];
    for (const card of player.PlayerCombatState?.Hand.Cards ?? []) {
      const node = combat.Ui.Hand.GetCard(card);
      if (node) {
        observe(node, prefix + 'Cards.NCard', 'hand.GetCard');
        observe(combat.Ui.Hand.GetCardHolder(card), prefix + 'Cards.Holders.NCardHolder', 'hand.GetCardHolder');
        break;
      }
    }
  }
  return { roots, receivers, observations, enums };
}

export async function auditReceivers(browser, firstPage, rules, originals, url) {
  const data = { contracts: rules.nodeContracts, bases: rules.nodeBases, nativeUses: rules.nodeUses, originals };
  const samples = {};
  const sample = async (page, label) => { samples[label] = await page.evaluate(inspect, data); };
  const first = firstPage;
  await sample(first, 'menu');
  await toCharSelect(first, 'standard');
  await embark(first, 1);
  await first.locator('.vp-btn.yes').click({ timeout: 1500 }).catch(() => {});
  await first.locator('.event').waitFor();
  await sample(first, 'standard-event');
  await finishStartingRoom(first);
  await sample(first, 'standard-map');
  for (const [name, kind, model] of [['rest','RestSite'], ['shop','Shop'], ['fake','Event','FakeMerchant'], ['treasure','Treasure'], ['combat','Boss','KaiserCrabBoss']]) {
    await first.evaluate(async ([kind, model]) => {
      const G = window.G;
      const target = !model ? null : kind === 'Event' ? G.ModelDb.Event(G[model]) : G.ModelDb.Encounter(G[model]).ToMutable();
      await G.RunManager.Instance.EnterRoomDebug(G.RoomType[kind], G.MapPointType.Unassigned, target, false);
    }, [kind, model]);
    await first.locator({ rest: '.rest', shop: '.shop', fake: '.merchant-btn', treasure: '.treasure', combat: '.combat-ui .card-node .card' }[name]).first().waitFor();
    await sample(first, 'standard-' + name);
  }
  for (const mode of ['blitz', 'dread']) {
    const page = await browser.newPage();
    try {
      await page.goto(new URL('?seed=MERCHANT&tutorials=off', url).href);
      await page.waitForFunction(() => window.ui?.screen === 'menu');
      await page.evaluate(() => { G.SaveManager.Instance.PrefsSave.FastMode = G.FastModeType.Instant; });
      await startRun(page, { mode, char: 1 });
      await sample(page, mode);
      if (mode === 'blitz') {
        await advanceBlitzFight(page, false);
        await page.waitForFunction(() => G.RunManager.Instance.State.ActFloor === 3);
        await advanceBlitzFight(page, false);
        await page.locator('.shop[data-kind=blitz-shop]').waitFor();
        await sample(page, 'blitz-shop');
      }
    } finally { await page.close(); }
  }
  return samples;
}
