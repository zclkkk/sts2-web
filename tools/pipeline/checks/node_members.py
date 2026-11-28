"""Partition node contracts only when the evidence covers the complete remaining signature."""
from collections import defaultdict
from functools import cache
import re
from . import coverage
from ..layout import REF, REPORTS, ROOT, TOOLS, fingerprint, write_json

PREFIX = 'MegaCrit.Sts2.Core.Nodes.'
NUMBERS = {'bool', 'byte', 'sbyte', 'short', 'ushort', 'int', 'uint', 'long', 'ulong', 'float', 'double', 'decimal'}


def return_priority(c):
    result = c['result'].rstrip('?')
    if result.split('<')[0] == 'System.Threading.Tasks.Task':
        return 'task'
    if result in NUMBERS or c['model']:
        return 'value'
    if result.startswith(('MegaCrit.Sts2.Core.Entities.', 'MegaCrit.Sts2.Core.Saves.')):
        return 'entity-or-save'
    if result.split('<')[0] == 'System.Threading.Tasks.TaskCompletionSource':
        return 'completion-source'
    return None


def excluded(site):
    path = site['file'].removeprefix('MegaCrit/Sts2/Core/')
    caller = site['caller'].split('(')[0]
    if path.startswith(('DevConsole/', 'AutoSlay/', 'Timeline/', 'Daily/')):
        return path.split('/')[0]
    if path in ('Debug/Bootstrapper.cs', 'Debug/FileDropHandler.cs', 'Debug/SentryService.cs'):
        return 'native-debug'
    if path == 'Entities/RestSite/MendRestSiteOption.cs':
        return 'RestSiteOption.Generate: Players.Count > 1'
    if path == 'Platform/Steam/SteamJoinCallbackHandler.cs' or caller.endswith('ReactionSynchronizer.HandleReactionMessage'):
        return 'network-invite-or-message'
    if path == 'Runs/ScoreUtility.cs' and caller.endswith('.DecodeDailyScore'):
        return 'daily-leaderboard'
    if path.endswith('/ScreenStateTracker.cs') and caller.endswith(('.OnCapstoneScreenChanged', '.OnOverlayStackChanged')):
        return 'guard: !IsSingleplayerOrFakeMultiplayer'
    return None


def packed_resource(name, pack):
    if name in pack:
        return True
    for suffix in ('.remap', '.import'):
        if name + suffix in pack:
            text = (REF/'godot'/(name + suffix)).read_text()
            targets = re.findall(r'^path(?:\.[\w-]+)?="res://([^"]+)"', text, re.M)
            return bool(targets) and all(target in pack for target in targets)
    return False


def variant_report(rules, samples, web, table, errors):
    contracts = rules['nodeContracts']
    matrix, receivers = defaultdict(lambda: defaultdict(set)), {}
    for scene, sample in samples.items():
        # The Standard journey visits the shop, treasure and combat after leaving the rest site.
        # A stale singleton still has all the right methods, so a method shape cannot detect it.
        roots = sample['roots']
        for path, active in (('Rooms.NRestSiteRoom.Instance', scene == 'standard-rest'),
                             ('NRun.Instance', scene != 'menu'),
                             ('Screens.Bestiary.NBestiary.Instance', False)):
            if path not in roots or (roots[path] is not None) != active:
                errors.append(f'{scene}: unexpected lifetime for {path}')
        receivers[scene] = [r for r in sample['receivers'] if r.get('match') is False or
                            any(use['missing'] for use in r.get('nativeUses', []))]
        for obs in sample['observations']:
            if obs['key'] in table and not contracts[obs['key']]['isStatic']:
                matrix[obs['key']][obs['actual']].add(obs['status'])
    rows, differences, source_differences = [], {}, {}
    for variant in web['variants']:
        owner = PREFIX + variant['original']
        lineage = {owner, *rules['nodeBases'].get(owner, [])}
        methods = {k: sorted(matrix[k].get(variant['name'], ())) for k in table
                   if contracts[k]['owner'] in lineage and not contracts[k]['isStatic']}
        if methods:
            rows.append(dict(**{k:v for k,v in variant.items() if k != 'own'}, contracts=methods,
                             sourceMembers=[k for k in methods if contracts[k]['name'] in variant['own']]))
    for key, statuses in matrix.items():
        real = {v['name']: sorted(statuses[v['name']]) for v in rows if key in v['contracts'] and v['name'] in statuses}
        if len({tuple(v) for v in real.values()}) > 1:
            differences[key] = real

    for key in table:
        if contracts[key]['kind'] != 'Method':
            continue
        sources = {v['original'] + '/' + v['name']: key in v['sourceMembers'] for v in rows if key in v['contracts']}
        if len(set(sources.values())) > 1:
            source_differences[key] = sources
    # A view can deliberately implement only a subset. Preserve which native calls and rule methods
    # its actual object can handle, including plain objects that have no TypeScript class declaration.
    shapes = {}
    for scene, sample in samples.items():
        for r in receivers[scene]:
            tag = scene + '/' + re.sub(r'\[\d+\]', '[]', r['path']) + '/' + r['type'] + '/' + str(r.get('actual'))
            methods = [(contracts[o['key']]['name'], o['status']) for o in sample['observations']
                       if o['path'] == r['path'] and contracts[o['key']]['kind'] == 'Method']
            missing = {(u['call'], tuple(u['missing'])) for u in r['nativeUses'] if u['missing']}
            shapes.setdefault(tag, set()).update([*methods, *[(m, 'missing-native') for m in r['missingNodeMethods']],
                                                   *[(m, ','.join(parts)) for m, parts in missing]])
    shapes = {k: sorted(v) for k, v in shapes.items()}
    # Both real merchants inherit the same contract. The fake has a different original class and Task.
    # Check the actual room's member, inventory and native parent even if the fallback singleton exists.
    for scene, variant in [('standard-shop','MerchantView'),('blitz-shop','BlitzMerchantView'),('standard-fake','FakeMerchantView')]:
        sample = samples[scene]
        root = next((r['path'] for r in sample['receivers'] if r.get('actual') == variant and r['match']), None)
        observed = {(o['path'], contracts[o['key']]['name']): o['status'] for o in sample['observations']}
        if not root or observed.get((root, 'FoulPotionThrown')) != 'bound' or observed.get((root + '.Inventory','IsOpen')) not in ('bound','stored'):
            errors.append(f'{scene}: missing merchant or potion receiver')
            continue
        if observed.get((root + '.Inventory', 'Close')) != 'bound':
            errors.append(f'{scene}: merchant inventory cannot close')
        parent = next((r for r in sample['receivers'] if r['path'] == root + '.MerchantButton.GetParent()'), {})
        if not parent.get('match') or parent.get('missingNodeMethods'):
            errors.append(f'{scene}: missing native node methods on the merchant button parent')
    result = dict(variants=rows, differences=differences, sourceDifferences=source_differences, receiverFindings=receivers,
                  nativeUses=rules['nodeUses'], receiverShapes=shapes)
    write_json(REPORTS/'node-variants.json', result)
    # Pin observed overrides on named variants (including known gaps). Do not fingerprint volatile frame state.
    def method_state(states):
        return sorted(set(states) - {'stored', 'bound'} | ({'implemented'} if 'bound' in states or 'stored' in states else set()))
    variants = {v['original'] + '/' + v['file'] + '#' + v['name']: {k: [k in v['sourceMembers'], method_state(st)] for k, st in v['contracts'].items()
            if contracts[k]['kind'] == 'Method'} for v in rows}
    return dict(variants=dict(count=len(variants), sha256=fingerprint(variants)),
                receivers=dict(count=len(shapes), sha256=fingerprint(shapes)))


def audit(rules, remaining, pack, live, web, errors):
    contracts = rules['nodeContracts']
    samples = live['samples']
    if not {'menu', 'standard-event', 'standard-map', 'standard-rest', 'standard-shop', 'standard-fake',
            'standard-treasure', 'standard-combat', 'blitz', 'blitz-shop', 'dread'} <= samples.keys():
        raise ValueError('missing ordinary-entry receiver samples')
    registered = {PREFIX + m['type'] + '.' + m['name']: m['web'] for m in live['methods'] if m['web']}
    observed = defaultdict(list)
    for scene, sample in samples.items():
        for row in sample['observations']:
            observed[row['key']].append(dict(scene=scene, path=row['path'], actual=row.get('actual'), status=row['status']))
    reviews = {}
    for group in coverage.read(TOOLS/'policy/node-reviews.json'):
        status = group['status']
        if (status not in {'web', 'replacement', 'noop', 'outside', 'open'} or
                (status == 'open') != bool(group.get('work')) or not group['reason'] or
                not group['web'] or not all((ROOT / p).is_file() for p in group['web'])):
            errors.append(f'incomplete node review: {group["members"]}')
        review = {k: v for k, v in group.items() if k != 'members'}
        for name in group['members']:
            if name in reviews:
                errors.append(f'duplicate node review: {name}')
            reviews[name] = review
    exists = cache(lambda name: packed_resource(name, pack))
    groups, table = defaultdict(dict), {}
    asset_helpers = ['Helpers.SceneHelper','Helpers.ImageHelper','Audio.Debug.TmpSfx','Nodes.CommonUi.NSubmenuPortrait']
    helper_digest = fingerprint([rules['typeSources']['MegaCrit.Sts2.Core.' + name] for name in asset_helpers])

    for key in sorted(remaining.keys() & contracts.keys()):
        c, sites = contracts[key], remaining[key]
        priority = return_priority(c)
        row = dict(declaration=c['file'], start=c['start'], end=c['end'], result=c['result'], priority=priority,
                   sites=sites, status='pending', observed=observed[key])
        evidence, reason = None, None
        if c['name'] in ('AssetPaths', 'scenePath') and c['isStatic']:
            paths = c['paths']
            if paths and all(p.startswith('res://') for p in paths):
                logical = [p.removeprefix('res://') for p in paths]
                missing = [p for p in logical if not exists(p)]
                if missing:
                    row['missingResources'] = missing
                    errors.append(f'missing referenced node resources: {key}: {missing}')
                else:
                    reason, evidence = 'package-assets', sorted(set(logical))
            else:
                row['unresolvedAssets'] = True
        elif c['enumValue'] is not None:
            if all(s['enums'].get(key) == c['enumValue'] for s in samples.values()):
                reason, evidence = 'enum', c['enumValue']
        else:
            reasons = [excluded(s) for s in sites]
            if reasons and all(reasons):
                reason, evidence = 'outside', sorted(set(reasons))
            elif c['isStatic'] and c['owner'].startswith(PREFIX + 'Vfx.') and c['name'] == 'Create' and c['owner'] + '.Create' in registered:
                reason, evidence = 'registered-factory', c['owner'] + '.Create'
        name = key.split(':', 1)[1].split(' -> ')[0].removeprefix(PREFIX)
        if not reason and name in reviews:
            review = reviews.pop(name)
            reason = 'review-' + review['status']
            row['review'] = review
            binding = registered.get(c['owner'] + '.' + c['name'])
            evidence = {'decision': review}
            if c['isStatic'] and c['kind'] == 'Method' and review['status'] == 'web':
                if not binding and not any(obs['status'] == 'bound' for obs in observed[key]):
                    errors.append(f'missing reviewed static Web method: {key}')
                evidence['registered'] = bool(binding)
            if review.get('sourceTypes'):
                evidence['sources'] = {t: rules['typeSources'][t] for t in review['sourceTypes']}
        if reason:
            signature = coverage.call_digest(rules, key, sites)
            inputs = [signature, evidence]
            if reason == 'registered-factory':
                inputs.append(fingerprint(registered[evidence]))
            if reason == 'package-assets':
                inputs.append(helper_digest)
            if reason == 'outside' and 'RestSiteOption.Generate: Players.Count > 1' in evidence:
                inputs.append(rules['typeSources']['MegaCrit.Sts2.Core.Entities.RestSite.RestSiteOption'])
            groups[reason][key] = fingerprint(inputs)
            row.update(status=reason, evidence=evidence)
            del remaining[key]
        else:
            errors.append('unreviewed node contract: ' + key)
        table[key] = row
    if reviews:
        errors.append(f'node reviews no longer match: {sorted(reviews)}')
    variant_receipt = variant_report(rules, samples, web, table, errors)
    write_json(REPORTS/'node-variant-baseline.proposed.json', variant_receipt)
    policy = TOOLS/'policy/node-variant-baseline.json'
    if not policy.exists() or coverage.read(policy) != variant_receipt:
        errors.append('Web variant method coverage changed: see node-variants.json')

    totals = {g: dict(count=len(items), sha256=fingerprint(items)) for g, items in groups.items()}
    write_json(REPORTS/'node-groups.proposed.json', totals)
    saved = TOOLS/'policy/node-groups.json'
    if not saved.exists() or coverage.read(saved) != totals:
        errors.append('review changed node evidence: see node-groups.proposed.json')
    write_json(REPORTS/'node-members.json', table)
    return {g: len(items) for g, items in groups.items()}
