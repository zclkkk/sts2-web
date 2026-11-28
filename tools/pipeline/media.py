"""Reusable, content-verified results for expensive media encoders."""
import json
import platform
import shutil
import subprocess
from importlib.metadata import version
from tempfile import TemporaryDirectory
from pathlib import Path
from PIL import features

from .assets import catalog, audio, fonts
from .assets.imports import records
from .layout import WORK, REF, TOOLS, digest, fingerprint, write_json

def inventory(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in sorted(folder.rglob('*')) if p.is_file()}

def cached_media(kind):
    inputs = json.loads((REF/'source.json').read_text())
    pack = json.loads((REF/'index/pck.json').read_text())
    if kind == 'audio':
        names = ('audio.py','fmod_bank.py')
        used = {p for p in pack if p.endswith('.bank')}
        versions = [inputs['vendor']['vgmstream-cli'], subprocess.check_output(['ffmpeg','-version'], text=True)]
        generate = audio.generate
    else:
        font = kind == 'fonts'
        importers = {'font_data_dynamic'} if font else {'texture','image','spine.atlas','spine.skel'}
        used = {p for p in pack if p.startswith('localization/') and (not font or p.endswith('.json'))}
        for path, (importer, _, payloads) in records(pack).items():
            if importer in importers:
                used.update([path+'.import', *payloads])
        if font:
            names = ('imports.py','fonts.py')
            versions = [version(p) for p in ('Brotli','fonttools','zstandard')]
            generate = fonts.generate
        else:
            used.update(p for p in pack if p.endswith('.tpsheet') or p.startswith('debug_audio/'))
            names = ('imports.py','catalog.py','graphics.py')
            versions = [version('Pillow'), features.version('webp')]
            generate = catalog.generate
    code = {name: digest(TOOLS/'pipeline/assets'/name) for name in names}
    key = fingerprint([{p:pack[p] for p in used}, inputs['referenceTools']['pck.py'], code,
                       versions, platform.python_version()])
    parent = WORK/'cache'/kind
    parent.mkdir(parents=True, exist_ok=True)
    entry = parent/key
    if entry.exists():
        if inventory(entry/'files') == json.loads((entry/'files.json').read_text()):
            print('Reusing verified', kind, flush=True)
            return entry/'files'
        shutil.rmtree(entry)
    with TemporaryDirectory(dir=parent) as tmp:
        result = Path(tmp)/'result'
        generate(result/'files')
        write_json(result/'files.json', inventory(result/'files'))
        result.rename(entry)
    return entry/'files'
