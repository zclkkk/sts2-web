"""Route the complete PCK, DLL and Roslyn inventory; retain explicit reviewed owners."""
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

from ..assets.imports import records
from ..layout import REF, REPORTS, ROOT, STAGE, TOOLS, digest, fingerprint, write_json

POLICY = TOOLS/'policy'
SOURCE = REF/'godot'


def read(path):
    return json.loads(path.read_bytes())


def resource_bucket(name, exported, dependencies, pending_imports):
    if name in pending_imports:
        return 'todo'
    if name in exported:
        return 'generated-scene'
    if name.startswith('.godot/') or name.endswith(('.import', '.remap')):
        return 'import-record'
    if name.startswith(('localization/', 'debug_audio/')) or name.endswith(('.bank', '.tpsheet')):
        return 'media-source'
    if name in dependencies:
        return 'scene-input'
    return 'todo'


def scene_inputs(exported, pack):
    from ..scenes.scenes import EXTRA_SHADERS
    pending = list(exported) + list(EXTRA_SHADERS) + ['scenes/combat/player_hand.tscn',
                                                      'scenes/cards/holders/hand_card_holder.tscn']
    seen = set()
    while pending:
        name = pending.pop()
        if name in seen:
            continue
        seen.add(name)
        if name.endswith(('.tscn','.tres','.gdshader','.gdshaderinc')) and name in pack:
            pending.extend(re.findall(r'res://([^"\s)]+)', (SOURCE/name).read_text()))
    return seen


def call_digest(rules, member, sites):
    uses = sorted((s['file'], s['caller'], s['expression'], s['context']) for s in sites)
    return fingerprint([rules['implementations'].get(member), uses])


def original_script(name):
    if not name.endswith('.cs'):
        return None
    path = REF/'csharp/sts2/MegaCrit/Sts2'/name.removeprefix('src/')
    return path if path.is_file() else None


def dependency_digest(roots, pack):
    found = {}
    def visit(name):
        if name in found:
            return
        script = original_script(name)
        if script:
            found[name] = digest(script)
            return
        if name not in pack:
            mapped = next((name + suffix for suffix in ('.import','.remap') if name + suffix in pack), None)
            if not mapped:
                raise ValueError(f'missing original dependency {name}')
            visit(mapped)
            return
        found[name] = pack[name]
        if name.endswith(('.tscn','.tres','.import','.remap','.gdshader','.gdshaderinc')):
            for child in re.findall(r'res://([^"\s)]+)', (SOURCE/name).read_text()):
                visit(child)
    for root in roots:
        visit(root)
    return fingerprint(found)


def inventory(live, stage=STAGE):
    from .node_members import audit
    rules = read(stage/'reports/rules.json')
    pack = read(REF/'index/pck.json')
    types = set(read(REF/'index/types.json'))
    if set(rules['types']) != types or rules['dllSha256'] != read(REF/'source.json')['assemblies']['sts2.dll']:
        raise ValueError('Roslyn compilation and reference assembly differ')
    web = json.loads(subprocess.check_output(['node', TOOLS/'web-checks/references.mjs', ROOT]))
    exported = set(read(stage/'assets/scenes/index.json'))
    claims = read(POLICY/'bindings.json')
    errors, reviewed, todo = [], [], defaultdict(dict)
    remaining = {key:list(sites) for key, sites in rules['members'].items()}
    for claim in claims:
        member, status = claim['member'], claim['status']
        where = claim.get('where', {})
        sites = [s for s in remaining.get(member, []) if all(s.get(k) == v for k,v in where.items())]
        if member not in remaining or (where and not sites):
            errors.append(f'claim no longer matches original use: {member}')
            continue
        signature = call_digest(rules, member, sites)
        actual = fingerprint([signature, dependency_digest(claim.get('resources', []), pack)])
        reviewed.append(dict(**claim, actual=actual, sites=sites))
        if status not in ('web','noop','outside') or not claim.get('reason') or actual != claim['fingerprint']:
            errors.append(f'review original claim ({status}): {member}')
        if status == 'web' and claim.get('binding') not in web['bindings']:
            errors.append(f'missing binding from ordinary Web entry: {claim.get("binding")}')
        if status == 'web' and 'expression' in where:
            receiver = re.fullmatch(r'(\w+) \. Instance \? \. (\w+) \. (\w+) \( \)', where['expression'])
            if receiver:
                cls, prop, method = receiver.groups()
                file = claim['binding'].split('#')[0]
                if not any(o['file']==file and o['original'].split('.')[-1]==cls and
                           o['getter']==prop and method in o['methods'] for o in web['objects']):
                    errors.append(f'missing method on returned {cls}.{prop}: {method}')
        if where and len(sites) != len(remaining[member]):
            remaining[member] = [s for s in remaining[member] if s not in sites]
        else:
            del remaining[member]
    direct = {r['member'].split(':', 1)[1].split(' -> ')[0].split('(')[0] for r in reviewed
              if r['status'] == 'web' and r['member'].startswith('static M:MegaCrit.Sts2.Core.Nodes.')}
    registered = {'MegaCrit.Sts2.Core.Nodes.' + m['type'] + '.' + m['name'] for m in live['methods'] if m['web']}
    if direct - registered:
        errors.append(f'missing live Web registration: {sorted(direct - registered)}')
    spine = read(POLICY/'spine-bindings.json')
    expected = {k for k in remaining if k.split(':',1)[-1].startswith('MegaCrit.Sts2.Core.Bindings.')}
    if {r['member'] for r in spine} != expected or len(spine) != len(expected):
        errors.append('review the complete Core.Bindings member inventory')
    for row in spine:
        key = row['member']
        sites = remaining.pop(key, None)
        if (not sites or call_digest(rules,key,sites) != row['fingerprint'] or
                row['status'] not in ('web','replacement','outside') or not (ROOT/row['owner']).is_file()):
            errors.append(f'review Spine binding and its callers: {key}')
        reviewed.append(dict(**row, sites=sites))
    node_groups = audit(rules, remaining, pack, live, web, errors)
    for member, sites in remaining.items():
        todo['member'][member] = call_digest(rules, member, sites)
    for name, kind in rules['types'].items():
        if kind == 'external':
            todo['type'][name] = rules['typeSources'].get(name)
    dependencies = scene_inputs(exported, pack)
    for path in sorted(dependencies):
        if not any(path+suffix in pack for suffix in ('','.import','.remap')) and not original_script(path):
            errors.append(f'missing original dependency of an exported scene: {path}')
    for sheet in SOURCE.rglob('*.tpsheet'):
        folder = sheet.relative_to(SOURCE).with_suffix('.sprites')
        for page in read(sheet)['textures']:
            for sprite in page['sprites']:
                dependencies.add(str(folder / Path(sprite['filename']).with_suffix('.tres')))
    for path in (SOURCE/'scenes/encounters').glob('*.tscn'):
        dependencies.add(str(path.relative_to(SOURCE)))
    # Unsupported logical importers still have a physical payload in .godot/imported.
    # Keep the logical record pending until its format has an identified consumer.
    pending_imports = set()
    for name, (kind, _, _) in records(pack).items():
        if kind in ('texture','image','font_data_dynamic','spine.atlas','spine.skel'):
            continue
        if kind in ('mp3','wav') and name.startswith('debug_audio/') and name in pack:
            continue
        pending_imports.add(name+'.import')
    resources = {p:[resource_bucket(p, exported, dependencies, pending_imports), sha] for p,sha in pack.items()}
    for p,(kind,sha) in resources.items():
        if kind == 'todo':
            todo['resource'][p] = sha
    for row in web['dynamic']:
        todo['dynamic'][row['file']+' '+row['path']] = row['path']
    for row in web['paths']:
        p = row['path'].removeprefix('res://').removeprefix('/').removeprefix('assets/')
        if not any(p + ext in pack for ext in ('','.import','.remap')):
            errors.append(f"missing original resource {row['file']}:{row['line']} {p}")
    # Group hashes cover every pending key and its evidence. Detailed rows belong in local reports.
    groups = defaultdict(dict)
    for bucket, rows in todo.items():
        for key, sig in rows.items():
            if bucket in ('type','member'):
                name = key.split(':',1)[-1].split(' -> ')[0].split('(')[0]
                group = '.'.join(name.split('.')[:4]) if name.startswith('MegaCrit.') else name.split('.')[0]
            else:
                group = key.split('/')[0] if bucket == 'resource' else key.split(' ')[0].split('/')[1]
            groups[bucket+'/'+(group or 'anonymous')][key] = sig
    grouped = {k:dict(count=len(rows), sha256=fingerprint(rows)) for k,rows in groups.items()}
    write_json(REPORTS/'pending-groups.proposed.json', grouped)
    stored = read(POLICY/'pending-groups.json') if (POLICY/'pending-groups.json').exists() else {}
    for key in sorted(grouped.keys() | stored.keys()):
        if grouped.get(key) != stored.get(key):
            errors.append(f'pending inventory changed: {key}')
    snapshot = dict(types=rules['types'], typeSources=rules['typeSources'], resources=resources,
                    members={m:call_digest(rules,m,s) for m,s in rules['members'].items()})
    write_json(REPORTS/'inventory.json', snapshot)
    write_json(REPORTS/'coverage.json', dict(reviewed=reviewed, nodeGroups=node_groups, todo=todo, staticUses=web['paths'],
                                             dynamic=web['dynamic'], errors=errors))
    return errors


def compare(previous):
    current = read(REPORTS/'inventory.json')
    old = read(previous)
    result = {}
    for group, rows in current.items():
        prev = old[group]
        result[group] = dict(added=sorted(rows.keys()-prev.keys()), removed=sorted(prev.keys()-rows.keys()),
                             changed=sorted(k for k in rows.keys() & prev.keys() if rows[k] != prev[k]))
    write_json(REPORTS/'changes.json', result)
    return result
