"""Subset game fonts against the characters actually present in localization."""
import io
import json
import os
import struct
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from ..layout import PACK, REF
from ..source.pck import Pck
from .imports import records
import zstandard
from fontTools import subset
from fontTools.ttLib import TTFont

def decode_fontdata(d):
    assert d[:4] == b'RSCC'; mode, bs, total = struct.unpack_from('<III', d, 4); bc = total // bs + 1
    sizes = struct.unpack_from(f'<{bc}I', d, 16); p = 16 + 4 * bc; dz = zstandard.ZstdDecompressor(); out = b''
    for s in sizes: out += dz.decompress(d[p:p + s], max_output_size=bs); p += s
    best = None; i = out.find(b'\x1f\x00\x00\x00')  # VARIANT_PACKED_BYTE_ARRAY
    while i != -1:
        L = struct.unpack_from('<I', out, i + 4)[0]
        if 0 < L <= len(out) - i - 8 and out[i + 8:i + 12] in (b'\x00\x01\x00\x00', b'OTTO', b'true', b'ttcf') and (best is None or L > best[1]):
            best = (i + 8, L)
        i = out.find(b'\x1f\x00\x00\x00', i + 1)
    assert best, 'no font blob found'; return out[best[0]:best[0] + best[1]]

def subset_font(job):
    source, payload, chars, dest = job
    raw = decode_fontdata(Pck(PACK).read(payload))
    target = dest/'fonts'/(Path(source).stem+'.woff2')
    try:
        font = TTFont(io.BytesIO(raw), recalcTimestamp=False)
        opts = subset.Options(flavor='woff2', hinting=False, desubroutinize=True, layout_features=['*'],
                              notdef_outline=True, ignore_missing_glyphs=True)
        subsetter = subset.Subsetter(opts)
        subsetter.populate(text=chars)
        subsetter.subset(font)
        font.flavor = 'woff2'
        font.save(target)
        return dict(src=source, out=str(target.relative_to(dest)), raw=len(raw),
                    bytes=target.stat().st_size, glyphs=len(font.getGlyphOrder()))
    except Exception as error:
        raise ValueError(f'could not subset font {source}') from error


def generate(dest):
    (dest/'fonts').mkdir(parents=True)
    imports = records(Pck(PACK).entries)
    chars = set()
    for table in (REF/'godot/localization').rglob('*.json'):
        chars.update(json.dumps(json.loads(table.read_bytes()), ensure_ascii=False))
    text = ''.join(sorted(chars))+''.join(map(chr,range(32,127)))
    jobs = [(src, paths[0], text, dest) for src,(kind, _, paths) in imports.items() if kind=='font_data_dynamic']
    # CJK subsets are memory intensive. Leave capacity for image conversion and the browser.
    with ProcessPoolExecutor(max_workers=min(3,len(os.sched_getaffinity(0)))) as workers:
        data = list(workers.map(subset_font, jobs))
    (dest/'fonts.json').write_text(json.dumps(data))
