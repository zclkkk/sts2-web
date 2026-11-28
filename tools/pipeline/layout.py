"""Paths shared by all Linux port stages. Game data enters through GAME only."""
from pathlib import Path
import hashlib
import json

ROOT = Path(__file__).resolve().parents[2]
GAME = ROOT.parent / 'Slay the Spire 2'
DLLS = GAME / 'data_sts2_linuxbsd_x86_64'
PACK = GAME / 'SlayTheSpire2.pck'
TOOLS = ROOT / 'tools'
VENDOR = TOOLS / 'env/vendor'
WORK = ROOT / '_work/port'
REF = WORK / 'reference'
STAGE = WORK / 'stage'
REPORTS = WORK / 'reports'
HISTORY = WORK / 'history'
RULES = Path('packages/core/src/gen')
LAYOUT = Path('packages/app/src/combat/gen')

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
