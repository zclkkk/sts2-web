"""Godot import records select the packed payloads used by the Web encoders."""
import re
from ..layout import REF


def records(entries):
    imports = {}
    for name in sorted(p for p in entries if p.endswith('.import')):
        text = (REF/'godot'/name).read_text()
        fields = dict(re.findall(r'^(importer|type|path(?:\.\w+)?)="([^"]*)"', text, re.M))
        imports[name[:-7]] = (fields.get('importer'), fields.get('type'),
                              [v.removeprefix('res://') for k,v in fields.items() if k.startswith('path')])
    return imports
