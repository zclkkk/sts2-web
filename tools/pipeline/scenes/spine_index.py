"""Index Spine creature visuals and encounter markers from the shared Godot scene parser."""
import json
from .godot import REF, load_scene, vec, skel_paths
from .scenes import control_rect

def world_transforms(nodes):
    """Scene-root space for every node: (ox, oy, sx, sy) with world = o + s * local. Rotation is ignored (the indexed
    nodes and their containers are unrotated). Control offsets count as the node's position."""
    by = {}
    for n in nodes:
        n['path'] = '.' if n['parent'] is None else n['name'] if n['parent'] == '.' else n['parent'] + '/' + n['name']
        by[n['path']] = n
    memo = {}
    def xf(path):
        if path not in memo:
            n = by.get(path)
            if n is None or n['parent'] is None: memo[path] = (0.0, 0.0, 1.0, 1.0)
            else:
                ox, oy, psx, psy = xf(n['parent'])
                pr = n['props']
                lx, ly = vec(pr.get('position')) if 'position' in pr else (float(pr.get('offset_left', 0)), float(pr.get('offset_top', 0)))
                sx, sy = vec(pr.get('scale'), (1, 1))
                memo[path] = (ox + psx * lx, oy + psy * ly, psx * sx, psy * sy)
        return memo[path]
    return xf

def index_scene(rel):
    nodes = [n.copy() for n in load_scene(rel) if n['type']]
    xf = world_transforms(nodes)
    parent_xf = lambda n: xf(n['parent']) if n['parent'] is not None else (0.0, 0.0, 1.0, 1.0)
    e = dict()
    for n in nodes:  # first match wins: state variants (IdleBounds/FlyingBounds…) list the default state first
        pr = n['props']
        if n['type'] == 'SpineSprite' and 'spine' not in e:
            ref = pr.get('skeleton_data_res')
            if isinstance(ref, dict) and 'res' in ref:
                sp = skel_paths(ref['res'])
                if sp:
                    ox, oy, sx, sy = xf(n['path'])
                    e['spine'] = sp
                    e['pos'] = [ox, oy]
                    e['scale'] = [sx, sy]
                    e['skin'] = pr.get('preview_skin', '"default"').strip('"')
        if n['type'] == 'Sprite2D' and 'sprite' not in e and n['parent'] in ('.', 'Visuals'):
            ref = pr.get('texture')
            if isinstance(ref, dict) and 'res' in ref:
                ox, oy, sx, sy = xf(n['path'])
                key = 'phobia' if n['name'] == 'PhobiaModeVisuals' else 'sprite'
                e[key] = dict(texture=ref['res'], pos=[ox, oy], scale=[sx, sy])
        if n['name'] == 'Bounds' and 'bounds' not in e:
            l, t, r, b = (float(pr.get(k, 0)) for k in ('offset_left', 'offset_top', 'offset_right', 'offset_bottom'))
            ox, oy, sx, sy = parent_xf(n)
            e['bounds'] = [ox + sx * l, oy + sy * t, sx * (r - l), sy * (b - t)]
        key = n['name'][0].lower() + n['name'][1:]
        if n['name'] in ('IntentPos', 'CenterPos', 'OrbPos', 'TalkPos') and key not in e:
            ox, oy, _, _ = xf(n['path'])
            e[key] = [ox, oy]
    # UpdateBounds uses the child IntentPos in container-local space. A state can
    # share the unique %Bounds control with the default pose (GroundedBounds).
    markers = (n for n in nodes if n['name'] == 'IntentPos' and n['parent'] != '.')
    by_path = {n['path']: n for n in nodes}
    for marker in markers:
        path = marker['parent']
        container = by_path[path]
        _, _, w, h = control_rect(container['props'], (0, 0))
        bounds = e['bounds']
        if child := by_path.get(path + '/Bounds'):
            x, y, width, height = control_rect(child['props'], (w, h))
            ox, oy, sx, sy = xf(path)
            bounds = [ox + x*sx, oy + y*sy, width*sx, height*sy]
        center = by_path.get(path + '/CenterPos')
        e.setdefault('poses', {})[path] = dict(bounds=bounds, intentPos=vec(marker['props'].get('position')),
            centerPos=list(xf(center['path'])[:2]) if center else e.get('centerPos'))
    return e

def generate(assets):
    out = {}
    for directory in ('scenes/creature_visuals', 'scenes/rest_site/characters', 'scenes/merchant/characters'):
        for path in sorted((REF / directory).iterdir()):
            if path.suffix == '.tscn':
                rel = path.relative_to(REF).as_posix()
                out[rel] = index_scene(rel)
    encounters = {}
    for path in sorted((REF / 'scenes/encounters').glob('*.tscn')):
        nodes = load_scene(path.relative_to(REF).as_posix())
        encounters[path.stem.upper()] = {n['name']: vec(n['props'].get('position')) for n in nodes if n['type'] == 'Marker2D'}
    out['encounters'] = encounters
    (assets / 'spine-index.json').write_text(json.dumps(out, indent=0))
