"""Parse original Godot values, resources, inherited scenes and node overrides."""
import os
import re
from ..layout import REF as REFERENCE

REF = REFERENCE / 'godot'
VAL_RE = re.compile(r'^(\w+)\((.*)\)$', re.S)


def parse_value(s, ext, sub):
    s = s.strip()
    if s.startswith('Array['):  # typed array literal, e.g. Array[Texture2D]([ExtResource("a"), ExtResource("b")])
        return [parse_value(m.group(0), ext, sub) for m in re.finditer(r'ExtResource\("[^"]+"\)', s)]
    if s in ('true', 'false'): return s == 'true'
    if s.startswith('"'): return s[1:-1].replace('\\"', '"').replace('\\n', '\n').replace('\\t', '\t').replace('\\\\', '\\')
    if s.startswith('[') and s.endswith(']'):  # plain array, e.g. a Curve's _data
        return [parse_value(x, ext, sub) for x in split_top(s[1:-1])]
    if s.startswith('&"'): return s[2:-1]
    if s.startswith('{') and s.endswith('}'):  # dictionary literal (Animation track keys, AnimationLibrary _data)
        out = {}
        for e in split_top(s[1:-1]):
            e = e.strip()
            if not e: continue
            q = e.index('"', 2 if e.startswith('&') else 1)
            out[parse_value(e[:q + 1], ext, sub)] = parse_value(e[q + 1:].lstrip()[1:], ext, sub)
        return out
    try: return float(s)
    except ValueError: pass
    m = VAL_RE.match(s)
    if not m: return s
    kind, args = m.group(1), m.group(2)
    if kind == 'ExtResource':
        rid = args.strip().strip('"')
        t, p = ext[rid]
        return {'res': p, 'rtype': t}
    if kind == 'SubResource':
        return sub[args.strip().strip('"')]
    if kind in ('Vector2', 'Vector2i', 'Vector3', 'Vector3i', 'Color', 'Rect2', 'Rect2i', 'Vector4') or kind.startswith('Packed'):
        try: return [float(x) for x in args.split(',') if x.strip()]
        except ValueError: return s
    return s


def split_top(s):
    """Split on commas that are not inside brackets or strings."""
    out, depth, q, cur = [], 0, False, ''
    for ch in s:
        if q:
            cur += ch
            if ch == '"': q = False
            continue
        if ch == '"': q = True
        elif ch in '([{': depth += 1
        elif ch in ')]}': depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur); cur = ''
        else:
            cur += ch
    if cur.strip(): out.append(cur)
    return out


def _open(v):
    """True while a value is unfinished: unbalanced brackets outside strings, or an unterminated string."""
    depth, q, esc = 0, False, False
    for ch in v:
        if q:
            if esc: esc = False
            elif ch == '\\': esc = True
            elif ch == '"': q = False
        elif ch == '"': q = True
        elif ch in '([{': depth += 1
        elif ch in ')]}': depth -= 1
    return q or depth > 0


def parse_block(body):
    props, key, buf = {}, None, ''
    for line in body.split('\n'):
        if key is not None:  # continuation of a multi-line value (brackets or a string with newlines)
            buf += '\n' + line
            if not _open(buf):
                props[key] = buf; key = None
            continue
        if ' = ' in line and not line.startswith(' '):
            k, v = line.split(' = ', 1)
            if _open(v):
                key, buf = k.strip(), v
            else:
                props[k.strip()] = v
    return props


_cache = {}


def parse_resources(text):
    """ext_resource id → (type, path); sub_resource id → {'type', **every property} (dependencies come first)."""
    ext = {m.group(3): (m.group(1), m.group(2)) for m in re.finditer(r'\[ext_resource type="(\w+)"[^\]]*?path="res://([^"]+)" id="([^"]+)"\]', text)}
    sub = {}
    for m in re.finditer(r'\[sub_resource type="(\w+)" id="([^"]+)"\]\n(.*?)(?=\n\[|\Z)', text, re.S):
        d = {'type': m.group(1)}
        for k, v in parse_block(m.group(3)).items():
            d[k] = parse_value(v, ext, sub)
        sub[m.group(2)] = d
    return ext, sub


_tres = {}


def load_tres(rel):
    """An external .tres resource (Curve, Gradient, materials, VisualShader) as {'type', **its [resource] properties}."""
    if rel in _tres: return _tres[rel]
    path = os.path.join(REF, rel)
    d = {}
    if rel.endswith('.tres'):
        text = open(path, encoding='utf-8').read()
        ext, sub = parse_resources(text)
        t = re.search(r'\[gd_resource type="(\w+)"', text)
        m = re.search(r'\[resource\]\n(.*)', text, re.S)
        d = {'type': t.group(1) if t else None, 'path': rel}
        if m:
            for k, v in parse_block(m.group(1)).items():
                d[k] = parse_value(v, ext, sub)
    _tres[rel] = d
    return d


def res_obj(v):
    """Resolve an ExtResource reference to a loaded .tres; sub-resources are already dicts."""
    if isinstance(v, dict) and v.get('res', '').endswith('.tres') and v.get('rtype') not in ('Texture2D', 'SpineSkeletonDataResource', 'PackedScene', 'Script'):
        return dict(load_tres(v['res']), res=v['res'], rtype=v.get('rtype'))
    return v


def skel_paths(tres_path, root=REF):
    p = os.path.join(root, tres_path)
    if not os.path.exists(p): raise FileNotFoundError(p)
    t = open(p).read()
    atlas = re.search(r'type="SpineAtlasResource"[^\]]*path="res://([^"]+)"', t)
    skel = re.search(r'type="SpineSkeletonFileResource"[^\]]*path="res://([^"]+)"', t)
    mix = re.search(r'default_mix = ([\d.]+)', t)
    if not atlas or not skel: return None
    return dict(atlas=atlas.group(1), skel=skel.group(1), mix=float(mix.group(1)) if mix else 0.1)

def load_scene(rel):
    if rel in _cache: return _cache[rel]
    path = os.path.join(REF, rel)
    text = open(path, encoding='utf-8').read()
    ext, sub = parse_resources(text)
    nodes = []
    for m in re.finditer(r'\[node name="([^"]+)"([^\]]*)\]\n?(.*?)(?=\n\[|\Z)', text, re.S):
        head = m.group(2)
        t = re.search(r'type="(\w+)"', head)
        par = re.search(r'parent="([^"]*)"', head)
        inst = re.search(r'instance=ExtResource\("([^"]+)"\)', head)
        props = {k: parse_value(v, ext, sub) for k, v in parse_block(m.group(3)).items()}
        nodes.append({
            'name': m.group(1), 'type': t.group(1) if t else None, 'parent': par.group(1) if par else None,
            'instance': ext[inst.group(1)][1] if inst and inst.group(1) in ext else None, 'props': props, 'children': [],
        })
    _cache[rel] = nodes
    return nodes


def build_tree(rel, parents=()):
    """Scene → root node dict with nested children; instanced sub-scenes are expanded in place."""
    if rel in parents:
        raise ValueError('circular scene instance: ' + ' -> '.join((*parents, rel)))
    ancestors = (*parents, rel)
    nodes = [dict(n, props=dict(n['props']), children=[]) for n in load_scene(rel)]
    root = nodes[0]
    if root['instance']:  # inherited scene
        base = build_tree(root['instance'], ancestors)
        base['props'].update(root['props']); base['name'] = root['name']
        root = base
    by_path = {'.': root}

    def index(n, path):
        for c in n['children']:
            p = c['name'] if path == '.' else f"{path}/{c['name']}"
            by_path[p] = c
            index(c, p)
    index(root, '.')
    for n in nodes[1:]:
        parent = by_path.get(n['parent'])
        if parent is None:
            raise ValueError(f"{rel}: missing parent {n['parent']} for {n['name']}")
        path = n['name'] if n['parent'] == '.' else f"{n['parent']}/{n['name']}"
        existing = next((c for c in parent['children'] if c['name'] == n['name']), None)
        if existing is not None and not n['type'] and not n['instance']:  # property override on an instanced child
            existing['props'].update(n['props'])
            continue
        if n['instance']:
            sub = build_tree(n['instance'], ancestors)
            sub['props'].update(n['props']); sub['name'] = n['name']
            n = sub
            index(n, path)
        parent['children'].append(n)
        by_path[path] = n
    return root


def vec(v, d=(0.0, 0.0)):
    return v if isinstance(v, list) and len(v) >= 2 else list(d)


def clear_cache():
    _cache.clear()
    _tres.clear()
