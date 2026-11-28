"""Exercise the staged game in an isolated copy of the ordinary app entry."""
import json
import os
import shutil
import socket
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from ..generate import PRODUCTS
from ..layout import REF, REPORTS, ROOT, STAGE, TOOLS, WORK


@contextmanager
def checkout():
    with TemporaryDirectory(dir=WORK) as temp:
        tree = Path(temp)
        for name in ('package.json','package-lock.json','tsconfig.base.json'):
            shutil.copy2(ROOT/name, tree/name)
        shutil.copytree(ROOT/'packages',tree/'packages',symlinks=True,
                        ignore=shutil.ignore_patterns('dist','gen','node_modules','*.tsbuildinfo'))
        for directory in PRODUCTS:
            shutil.copytree(STAGE/directory, tree/directory, copy_function=os.link)
        (tree/'node_modules').symlink_to(ROOT/'node_modules')
        (tree/'tools').mkdir()
        (tree/'tools/e2e').symlink_to(TOOLS/'e2e')
        yield tree


@contextmanager
def server(tree):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port = sock.getsockname()[1]
    url = f'http://127.0.0.1:{port}'
    with (REPORTS/'vite.log').open('w') as log:
        proc = subprocess.Popen([ROOT/'node_modules/.bin/vite','--port',str(port),'--strictPort'],
                                cwd=tree/'packages/app',stdout=log,stderr=subprocess.STDOUT)
        try:
            for _ in range(150):
                if proc.poll() is not None:
                    raise RuntimeError(f'Vite exited; see {log.name}')
                try:
                    with urlopen(url,timeout=1):
                        break
                except OSError:
                    time.sleep(.2)
            else:
                raise TimeoutError(url)
            yield url
        finally:
            proc.terminate()
            proc.wait()


def verify():
    from .spine import native_poses
    native_poses()
    def run(name, command, env=None):
        print('Checking', name, flush=True)
        log = REPORTS/name
        with log.open('w') as out:
            result = subprocess.run(command, cwd=tree, env=env, stdout=out,stderr=subprocess.STDOUT)
        if result.returncode:
            raise RuntimeError(f'{name} failed: {log.read_text()[-1200:]}')
    with checkout() as tree:
        run('rule-references.log', ['node',TOOLS/'web-checks/check-refs.mjs'])
        run('audio-events.log', ['node',TOOLS/'web-checks/fmod_events.mjs'])
        run('tests.log',['npm','test'])
        run('build.log',['npm','run','build'])
        with server(tree) as url:
            env = dict(os.environ, URL=url, NODE_CONTRACTS=str(STAGE/'reports/rules.json'), CHROME=os.environ.get('CHROME') or shutil.which('chromium') or 'chromium')
            run('shaders.log',['node',TOOLS/'e2e/shaders.mjs'],env)
            geometry = REPORTS/'spine-geometry.json'
            run('spine-geometry.log',['node',TOOLS/'web-checks/spine-geometry.mjs',geometry],env)
            run('creature-bounds.log',['node',TOOLS/'web-checks/creature-bounds.mjs',geometry],env)
            run('nodes.json',['node',TOOLS/'web-checks/audit-node-calls.mjs',REF/'godot'],env)
        nodes = json.loads((REPORTS/'nodes.json').read_text())
        if nodes['resources']['missingTextures'] or nodes['resources']['missingScenes']:
            raise ValueError('unresolved VFX scenes or textures; see nodes.json')
        return nodes
