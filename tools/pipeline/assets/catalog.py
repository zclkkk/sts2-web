"""Produce Web graphics, localization, original patch notes and font subsets."""
import json
import multiprocessing
import os
import re
from pathlib import Path

from ..layout import PACK, REF
from ..source.pck import Pck
from . import graphics as gfx
from .imports import records


def compact(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')))


def generate(dest):
    dest.mkdir(parents=True, exist_ok=True)
    pack = Pck(PACK)
    godot = REF / 'godot'
    imports = records(pack.entries)
    manifest = dict(scale=gfx.SCALE, min_scale_side=gfx.MIN_SCALE_SIDE, max_side=gfx.MAX_SIDE, webp_quality=gfx.WEBP_Q)
    locale = godot / 'localization'
    tables = sorted(locale.rglob('*.json'))
    chars = set()
    for path in tables:
        data = json.loads(path.read_bytes())
        chars.update(json.dumps(data, ensure_ascii=False))
        compact(dest / 'i18n' / path.relative_to(locale), data)
    langs = sorted(p.name for p in (dest / 'i18n').iterdir() if p.is_dir())
    compact(dest / 'i18n/index.json', dict(languages=langs, tables=sorted(p.stem for p in (locale / 'eng').glob('*.json'))))
    notes = sorted((locale / 'eng/patch_notes').glob('*.md'))
    compact(dest / 'patch_notes/index.json', [p.name for p in notes])
    for note in notes:
        (dest / 'patch_notes' / note.name).write_bytes(note.read_bytes())
    manifest['i18n'] = dict(files=len(tables), chars=len(chars))
    debug = {}
    for name in pack.paths(lambda p: p.startswith('debug_audio/') and Path(p).suffix in {'.mp3','.wav','.ogg'}):
        leaf = name.removeprefix('debug_audio/')
        path = dest / 'audio/debug' / leaf
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(pack.read(name))
        debug[leaf] = [leaf]
    for name in pack.paths(lambda p: p.startswith('debug_audio/') and p.endswith('.tres')):
        refs = re.findall(r'path="res://debug_audio/([^"]+)"', (godot / name).read_text())
        if any(ref not in debug for ref in refs):
            raise ValueError(f'missing clip in {name}')
        debug[name.removeprefix('debug_audio/')] = refs
    compact(dest / 'audio/debug/index.json', dict(sorted(debug.items())))
    manifest['debug_audio'] = dict(files=sum(not p.endswith('.tres') for p in debug), sets=sum(p.endswith('.tres') for p in debug))
    manifest['spine'] = gfx.build_spine(pack, imports, dest)
    sheets = pack.paths(lambda p: p.endswith('.tpsheet'))
    pages = {str(Path(s).parent / t['image']) for s in sheets for t in json.loads(pack.read(s))['textures']}
    manifest['atlases'] = [gfx.build_atlas(pack, imports, sheet, dest) for sheet in sheets]
    jobs = [(src, targets[0], dest) for src,(kind, _, targets) in imports.items()
            if kind in ('texture','image') and src not in pages]
    with multiprocessing.Pool(min(10, len(os.sched_getaffinity(0))), initializer=gfx._init, initargs=(PACK,)) as pool:
        manifest['textures'] = sorted(pool.imap_unordered(gfx._tex_job, jobs, chunksize=4), key=lambda t: t['src'])
    (dest / 'manifest.json').write_text(json.dumps(manifest, indent=1))
