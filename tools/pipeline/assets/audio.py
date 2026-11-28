"""Decode banks once and encode both browser formats from each unique WAV."""
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from .fmod_bank import fsb_names, sample_files, write_events
from ..layout import PACK, WORK, VENDOR, digest
from ..source.pck import Pck


def encode(wav, target, sfx):
    target.parent.mkdir(parents=True, exist_ok=True)
    common = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-i', wav, '-map_metadata', '-1', '-ac', '1']
    # Ogg otherwise chooses a random stream serial each time.
    subprocess.run(common + ['-fflags', '+bitexact', '-c:a', 'libopus', '-b:a', '12k' if sfx else '16k',
                             '-vbr', 'on', target], check=True)
    subprocess.run(common + ['-ar', '48000', '-c:a', 'libmp3lame', '-b:a', '32k' if sfx else '48k',
                             '-threads', '1', '-write_xing', '1', target.with_suffix('.mp3')], check=True)


def generate(dest):
    pack = Pck(PACK)
    dest.mkdir(parents=True, exist_ok=True)
    manifest, unique, aliases = {}, {}, {}
    with ThreadPoolExecutor(max_workers=min(8,len(os.sched_getaffinity(0)))) as workers:
        for path in pack.paths(lambda p: p.endswith('.bank')):
            bank = Path(path).stem
            data = pack.read(path)
            names = [] if bank.endswith('.strings') else sample_files(bank, fsb_names(data))
            print(f'Audio {bank}: {len(names)} streams', flush=True)
            duplicate, jobs, wav_bytes = {}, [], 0
            with TemporaryDirectory(dir=WORK) as scratch:
                tmp = Path(scratch)
                bankfile = tmp / Path(path).name
                bankfile.write_bytes(data)
                if names:
                    subprocess.run([VENDOR / 'vgmstream-cli', '-S', '0', '-o', tmp / '?s.wav', bankfile],
                                   check=True, stdout=subprocess.DEVNULL)
                wavs = sorted(tmp.glob('*.wav'), key=lambda p: int(p.stem))
                if len(wavs) != len(names):
                    raise ValueError(f'{bank}: expected {len(names)} samples, decoded {len(wavs)}')
                # Use the established bank/name order for cross-bank deduplication.
                for name, wav in sorted(zip(names, wavs)):
                    wav_bytes += wav.stat().st_size
                    checksum = digest(wav)
                    if checksum in unique:
                        duplicate[name] = unique[checksum]
                    else:
                        unique[checksum] = name
                        jobs.append(workers.submit(encode, wav, dest / name, 'sfx' in bank.lower()))
                for job in jobs:
                    job.result()
            aliases.update(duplicate)
            manifest[bank] = dict(streams=len(names), unique=len(jobs), aliases=duplicate,
                                  kbps=12 if 'sfx' in bank.lower() else 16, channels=1, bank_bytes=len(data),
                                  wav_bytes=wav_bytes, bytes=sum(p.stat().st_size for p in (dest/bank).glob('*.ogg')))
    files = sorted(unique.values())
    (dest/'manifest.json').write_text(json.dumps(manifest, indent=1))
    (dest/'index.json').write_text(json.dumps(dict(files=files, aliases=aliases), separators=(',', ':')))
    write_events(pack, dest, files, aliases)
