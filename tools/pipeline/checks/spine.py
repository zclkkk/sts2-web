"""Cross-check expanded native creature scenes, animation graphs and the Web candidate."""
import cmath
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import re
from collections import Counter

from ..layout import GAME, PACK, REF, REPORTS, STAGE, TOOLS, write_json
from ..scenes.godot import build_tree


def audit(stage=STAGE):
    godot = REF/'godot'
    models = REF/'csharp/sts2/MegaCrit/Sts2/Core/Models/Monsters'
    states = {}
    for file in models.glob('*.cs'):
        groups = re.findall(r'BoundsContainer\s*=\s*"([^"]+)"', file.read_text())
        if groups:
            key = re.sub(r'(?<!^)(?=[A-Z])', '_', file.stem).lower()
            states[key] = set(groups)
    index = json.loads((stage/'assets/spine-index.json').read_bytes())
    combat = build_tree('scenes/combat/creature.tscn')
    intent = next(n['props'] for n in combat['children'] if n['name'] == 'Intents')
    result, totals = {}, Counter()
    creatures = sorted((godot/'scenes/creature_visuals').glob('*.tscn'))
    for file in [*creatures, godot/'scenes/vfx/sovereign_blade.tscn']:
        creature = file.parent.name == 'creature_visuals'
        key = file.relative_to(godot).as_posix()
        native, bones = {}, {}
        def walk(node, path, owner):
            native[path] = node
            props = node['props']
            if node['type'] == 'SpineSprite':
                owner = path
            if node['type'] == 'SpineBoneNode':
                if owner is None:
                    raise ValueError(f'{key}: {path} has no SpineSprite ancestor')
                mode = 'drive' if props.get('bone_mode') == 1 else 'follow'
                # Three authored points in owner space, calculated directly through the
                # instance path (including intermediate Node2Ds), independent of the exporter.
                points = [0j, 1+0j, 1j]
                ancestor = path
                while ancestor != owner:
                    p = native[ancestor]['props']
                    x, y = p.get('position', (0, 0))
                    sx, sy = p.get('scale', (1, 1))
                    axis = cmath.rect(sx, p.get('rotation', 0))
                    up = 1j * cmath.rect(sy, p.get('rotation', 0) + p.get('skew', 0))
                    points = [complex(x,y) + v.real*axis + v.imag*up for v in points]
                    ancestor = ancestor.rpartition('/')[0] or '.'
                bones[path] = dict(owner=owner, bone=props['bone_name'], mode=mode,
                                   points=[[v.real,v.imag] for v in points])
                if creature:
                    totals[mode] += 1
            for child in node['children']:
                walk(child, child['name'] if path == '.' else path+'/'+child['name'], owner)
        walk(build_tree(key), '.', None)
        scene = json.loads((stage/'assets/scenes'/file.relative_to(godot).with_suffix('.json')).read_bytes())
        actual = {p: b for p,b in scene.get('rig',{}).items() if 'mode' in b}
        if actual.keys() != bones.keys():
            raise ValueError(f'{key}: original and exported bone paths differ: {actual.keys() ^ bones.keys()}')
        for p, b in bones.items():
            if any(actual[p][k] != b[k] for k in ('owner','mode','bone')):
                raise ValueError(f'{key}: wrong owner, bone or mode at {p}')
            if b['mode'] == 'drive':
                chain, ancestor = [], p
                while ancestor != b['owner']:
                    chain.append(scene['rig'][ancestor]['m'])
                    ancestor = ancestor.rpartition('/')[0] or '.'
                for point, expected in zip((0j,1+0j,1j), b['points']):
                    for a,by,c,d,x,y in chain:
                        point = complex(x,y) + point.real*complex(a,by) + point.imag*complex(c,d)
                    if abs(point-complex(*expected)) > 1e-5:
                        raise ValueError(f'{key}: Drive transform chain differs at {p}')
            if not any(it['p'] == b['owner'] and it['k'] == 'spine' for it in scene['items']):
                raise ValueError(f'{key}: no rendered skeleton at {b["owner"]}')
        poses = {}
        for group in states.pop(file.stem, set()):
            ctrl = native[group]['props']
            def rect(p, size):
                return [p.get('offset_'+side, 0) + p.get('anchor_'+side, 0)*size[i%2]
                        for i,side in enumerate(('left','top','right','bottom'))]
            l,t,r,b = rect(ctrl, [0,0])
            local = native.get(group+'/Bounds')
            box = rect((local or native['Bounds'])['props'], [r-l,b-t] if local else [0,0])
            x,y,x2,y2 = box
            center = native[group+'/CenterPos']['props']['position']
            poses[group] = dict(bounds=[x+(l if local else 0),y+(t if local else 0),x2-x,y2-y],
                                centerPos=[center[0]+l, center[1]+t], intentPos=native[group+'/IntentPos']['props']['position'])
        if index.get(key,{}).get('poses',{}) != poses:
            raise ValueError(f'{key}: exported geometry differs from C# BoundsContainer scene children')
        if bones or poses:
            base = None
            if poses:
                p = native['Bounds']['props']
                x,y,r,b = (p.get('offset_'+side,0) for side in ('left','top','right','bottom'))
                if not p.get('unique_name_in_owner') or not native['CenterPos']['props'].get('unique_name_in_owner'):
                    raise ValueError(f'{key}: review unique %Bounds and %CenterPos resolution')
                base = dict(bounds=[x,y,r-x,b-y], centerPos=native['CenterPos']['props']['position'])
                if any(index[key][field] != value for field,value in base.items()):
                    raise ValueError(f'{key}: incorrect root geometry')
            skeletons = {}
            for bone_path, binding in bones.items():
                owner = binding['owner']
                props = native[owner]['props']
                sprite = skeletons.setdefault(owner, dict(resource=props['skeleton_data_res']['res'],
                    skin=props.get('preview_skin','default'), animation=props.get('preview_animation',''),
                    primary=not any(native.get('/'.join(owner.split('/')[:i]),{}).get('type')=='SpineSprite'
                                    for i in range(1,len(owner.split('/')))), nodes={}))
                path = bone_path
                while path != owner:
                    p = native[path]['props']
                    sprite['nodes'][path] = dict(kind=native[path]['type'], properties={k:p[k] for k in
                        ('position','rotation','skew','scale','bone_name','bone_mode','slot_name') if k in p})
                    path = path.rpartition('/')[0] or '.'
            result[key] = dict(creature=creature, bones=bones, poses=poses, root=base, skeletons=skeletons,
                               intentHeight=intent['offset_bottom']-intent['offset_top'])
        totals['states'] += len(poses)
        totals['driveScenes'] += creature and any(b['mode']=='drive' for b in bones.values())
    if states or totals != dict(follow=62, drive=45, states=9, driveScenes=34):
        raise ValueError(f'review creature presentation inventory: {totals}, unmatched C# models {states}')
    write_json(REPORTS/'spine-geometry.json', result)
    return result

def write_pose_layout(pack, key, scene):
    """Retain native Control ownership, anchors and offsets without starting game room scripts."""
    original = (REF/'godot'/key).read_text()
    groups = set(scene['poses'])
    keep = {'Bounds', 'CenterPos', 'IntentPos'} | groups
    nodes = ['[gd_scene format=3]', '[node name="Visuals" type="Node2D"]']
    for section in re.split(r'(?=^\[)', original, flags=re.M):
        node = re.match(r'\[node name="([^"]+)" type="[^"]+" parent="([^"]+)"', section)
        if node and node[1] in keep and (node[2] == '.' or node[2] in groups):
            nodes.append(section.strip())
    pack.writestr('geometry/'+Path(key).name, '\n\n'.join(nodes)+'\n')


def pose_lookups():
    source = REF/'csharp/sts2/MegaCrit/Sts2/Core/Nodes/Combat'
    creature = (source/'NCreature.cs').read_text().split('private void UpdateBounds(Node boundsContainer)',1)[1].split('\n\t}',1)[0]
    visuals = (source/'NCreatureVisuals.cs').read_text()
    def lookup(text, pattern):
        match = re.search(pattern, text)
        if not match:
            raise ValueError('Review original NCreature.UpdateBounds and NCreatureVisuals marker lookups')
        return match[1]
    return dict(bounds=lookup(creature,r'boundsContainer\.GetNode<Control>\("([^"]+)"\)'),
                intent=lookup(creature,r'boundsContainer\.GetNode<Marker2D>\("([^"]+)"\)'),
                center=lookup(visuals,r'VfxSpawnPosition = GetNode<Marker2D>\("([^"]+)"\)'))


def native_poses():
    """Run the installed game's Spine extension without loading the game or a player profile."""
    result = audit()
    with TemporaryDirectory() as temp:
        tmp = Path(temp)
        project = tmp/'geometry.zip'
        with ZipFile(project, 'w') as pack:
            pack.writestr('project.godot','config_version=5\n[application]\nconfig/name="Spine geometry"\n[dotnet]\nproject/assembly_name="sts2"\n')
            extension = 'addons/spine/spine_godot_extension.gdextension'
            pack.writestr('.godot/extension_list.cfg','res://'+extension+'\n')
            pack.writestr('.godot/global_script_class_cache.cfg','list=[]\n')
            pack.write(REF/'godot'/extension, extension)
            pack.write(TOOLS/'web-checks/spine-reference.gd','geometry.gd')
            pack.writestr('lookups.json',json.dumps(pose_lookups()))
            for key, scene in result.items():
                if scene['poses']:
                    write_pose_layout(pack,key,scene)
        output = tmp/'poses.json'
        cmd = [GAME/'SlayTheSpire2','--headless','--main-pack',project,'--script','res://geometry.gd',
               '--',PACK, REPORTS/'spine-geometry.json', output]
        with (REPORTS/'spine-native.log').open('w') as log:
            subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, timeout=90, check=True,
                           env=dict(os.environ,XDG_DATA_HOME=str(tmp),XDG_CONFIG_HOME=str(tmp),XDG_CACHE_HOME=str(tmp)))
        poses = json.loads(output.read_bytes())
        for key, scene in result.items():
            if poses[key]['skeletons'].keys() != scene['skeletons'].keys():
                raise ValueError(f'{key}: native skeleton coverage differs')
            scene['native'] = poses[key]['skeletons']
            scene['resolved'] = poses[key]['layout']
            if scene['resolved'].keys() != scene['poses'].keys():
                raise ValueError(f'{key}: native pose coverage differs')
        write_json(REPORTS/'spine-geometry.json',result)
