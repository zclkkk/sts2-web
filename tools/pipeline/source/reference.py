"""Build a reference snapshot from the installed game, independent of Web assets."""
import json
import re
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from .. import compiler
from ..layout import DLLS, GAME, PACK, REF, TOOLS, VENDOR, WORK, digest, write_json
from .pck import Pck
from .gdc import decompile

ILSPY = VENDOR / 'ilspycmd.9.1.0.7988.nupkg'
REFERENCE_EXT = {'.tscn', '.tres', '.gdshader', '.gdshaderinc', '.tpsheet', '.cfg',
                 '.gdextension', '.import', '.remap', '.md', '.gdc'}

def source_inputs():
    vendor = json.loads((VENDOR / 'checksums.json').read_text())
    for name, expected in vendor.items():
        if digest(VENDOR / name) != expected:
            raise ValueError(f'vendored tool fingerprint mismatch: {name}')
    release = json.loads((GAME / 'release_info.json').read_text())
    assemblies = {p.name: digest(p) for p in sorted(DLLS.glob('*.dll'))}
    for name in ('sts2.dll', 'SmartFormat.dll', 'GodotSharp.dll'):
        if name not in assemblies:
            raise FileNotFoundError(DLLS / name)
    scripts = sorted((TOOLS / 'pipeline/source').glob('*.py')) + [TOOLS/'cs2ts/AssemblyIndex.cs']
    return dict(release=release, pck=digest(PACK), assemblies=assemblies, vendor=vendor,
                referenceTools={p.name: digest(p) for p in scripts},
                decompilerRuntime=subprocess.check_output(['dotnet','--version'],text=True).strip())

def contents(directory):
    return {str(p.relative_to(directory)): digest(p) for sub in ('godot','csharp','index')
            for p in sorted((directory/sub).rglob('*')) if p.is_file()}


def prepare():
    inputs = source_inputs()
    if ((REF / 'source.json').is_file() and json.loads((REF/'source.json').read_text()) == inputs
            and (REF/'files.json').is_file() and contents(REF) == json.loads((REF/'files.json').read_text())):
        return inputs
    with TemporaryDirectory(dir=WORK) as tmp:
        temp = Path(tmp)
        target = temp / 'reference'
        godot = target / 'godot'
        pack = Pck(PACK)
        for name in pack.entries:
            dest = godot / name
            if not dest.resolve().is_relative_to(godot):
                raise ValueError(f'invalid res:// path: {name}')
            if dest.suffix in REFERENCE_EXT or name.startswith('localization/'):
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(pack.read(name))
            if name.endswith(('.import', '.remap')):
                payloads = re.findall(r'^path(?:\.\w+)?="res://([^"]+)"', pack.read(name).decode(), re.M)
                if any(p not in pack.entries for p in payloads):
                    raise ValueError(f'missing import payload: {name}')
                if name.endswith('.gd.remap'):
                    dest.with_suffix('').write_text(decompile(pack.read(payloads[0])))
        write_json(target / 'index/pck.json', pack.digests)
        with ZipFile(ILSPY) as package:
            package.extractall(temp / 'ilspy')
        command = ['dotnet', '--roll-forward', 'Major', temp / 'ilspy/tools/net8.0/any/ilspycmd.dll']
        for name in ('sts2','SmartFormat'):
            print('Decompiling', name, flush=True)
            subprocess.run(command + [DLLS / (name + '.dll'), '-p', '-o', target / 'csharp' / name,
                                      '-r', DLLS, '--nested-directories', '--disable-updatecheck'], check=True)
        compiler.run('--index-assembly', DLLS/'sts2.dll', target/'index/types.json')
        write_json(target / 'files.json', contents(target))
        write_json(target / 'source.json', inputs)
        if REF.exists():
            REF.rename(temp / 'previous')
        try:
            target.rename(REF)
        except BaseException:
            if (temp / 'previous').exists():
                (temp / 'previous').rename(REF)
            raise
    return inputs
