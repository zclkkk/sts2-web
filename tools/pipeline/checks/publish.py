"""Publish verified products under the CLI lock. Recover interrupted transactions on entry."""
import json
import shutil
from pathlib import Path

from ..generate import PRODUCTS, products
from ..layout import ROOT, STAGE, WORK, write_json

TRANSACTION = WORK/'publish'


def recover():
    if not TRANSACTION.exists():
        return
    journal = TRANSACTION/'journal.json'
    if journal.exists() and not (TRANSACTION/'done').exists():
        for name, existed in reversed(json.loads(journal.read_text())):
            target, backup = ROOT/name, TRANSACTION/'before'/name
            if backup.exists():
                if target.exists():
                    shutil.rmtree(target)
                backup.rename(target)
            elif not existed and not (TRANSACTION/'after'/name).exists() and target.exists():
                shutil.rmtree(target)
    shutil.rmtree(TRANSACTION)


def publish(receipt, previous):
    if previous == receipt['products']:
        return
    TRANSACTION.mkdir()
    try:
        entries = []
        for folder in PRODUCTS:
            target = ROOT/folder
            entries.append((str(folder), target.exists()))
            shutil.copytree(STAGE/folder, TRANSACTION/'after'/folder)
            (TRANSACTION/'before'/folder).parent.mkdir(parents=True,exist_ok=True)
        if products(TRANSACTION/'after') != receipt['products']:
            raise RuntimeError('candidate copy differs from its verified receipt')
        if products(ROOT) != previous:
            raise RuntimeError('published files changed during verification; retry after reviewing edits')
        write_json(TRANSACTION/'journal.tmp', entries)
        (TRANSACTION/'journal.tmp').rename(TRANSACTION/'journal.json')
        for name, exists in entries:
            target = ROOT/name
            target.parent.mkdir(parents=True, exist_ok=True)
            if exists:
                target.rename(TRANSACTION/'before'/name)
            (TRANSACTION/'after'/name).rename(target)
        (TRANSACTION/'done').touch()
    finally:
        recover()
