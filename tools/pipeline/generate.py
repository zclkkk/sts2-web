"""Generate a complete candidate, including its original-source boundary inventory."""
import json
import shutil
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from . import compiler
from .layout import DLLS, LAYOUT, REF, ROOT, RULES, STAGE, TOOLS, WORK, digest, fingerprint, write_json
from .media import cached_media, inventory
from .scenes import scenes, spine_index

PRODUCTS = (Path('assets'), RULES, LAYOUT)


def products(root):
    return {str(directory / name): sha for directory in PRODUCTS
            for name, sha in inventory(root / directory).items()}


def generate(inputs):
    code = [p for p in (TOOLS/'pipeline').rglob('*.py') if p.parent.name != 'checks']
    code += list((TOOLS/'cs2ts').glob('*.cs')) + list((TOOLS/'cs2ts').glob('*.csproj'))
    # Verify both encoder caches before considering an existing candidate.
    with ProcessPoolExecutor(max_workers=3) as pool:
        graphics, audio, fonts = pool.map(cached_media, ('graphics','audio','fonts'))
    key = fingerprint([inputs, graphics.parent.name, audio.parent.name, fonts.parent.name,
                       {str(p.relative_to(TOOLS)): digest(p) for p in code}])
    receipt = STAGE/'receipt.json'
    if receipt.is_file():
        old = json.loads(receipt.read_text())
        if (old['key'] == key and products(STAGE) == old['products']
                and inventory(STAGE/'reports') == old['reports']):
            return old
    with TemporaryDirectory(dir=WORK) as tmp:
        temp = Path(tmp)
        stage = temp/'stage'
        assets = stage/'assets'
        shutil.copytree(graphics, assets)
        shutil.copytree(audio, assets/'audio', dirs_exist_ok=True)
        shutil.copytree(fonts/'fonts', assets/'fonts')
        manifest = json.loads((assets/'manifest.json').read_text())
        manifest['fonts'] = json.loads((fonts/'fonts.json').read_text())
        (assets/'manifest.json').write_text(json.dumps(manifest,indent=1))
        scenes.generate(stage)
        spine_index.generate(assets)
        reports = stage/'reports'
        compiler.run(REF/'csharp/sts2', REF/'csharp/SmartFormat', DLLS, stage/RULES, reports)
        result = dict(key=key, release=inputs['release'], products=products(stage), reports=inventory(reports))
        write_json(stage/'receipt.json', result)
        if STAGE.exists():
            STAGE.rename(temp/'previous')
        try:
            stage.rename(STAGE)
        except BaseException:
            if (temp/'previous').exists():
                (temp/'previous').rename(STAGE)
            raise
        print(f"Candidate ready: {len(result['products'])} files", flush=True)
        return result
