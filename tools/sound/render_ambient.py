#!/usr/bin/env python3
"""Render the sky music offline, from the files the site serves, so it can be heard without the site.

    python3 tools/sound/render_ambient.py OUT.mp3 [--seed 1] [--seconds 120]

The schedule comes from the real composer (node runs tools/sound/ambient-schedule.ts); every note is the piano
sample the site would pick (nearest of C3, A3, C5), cut from the decoded public/sound/scene.mp3, re-pitched by
resampling as a playbackRate does, and scaled by its gain. Prints the loudness of the result.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from measure import FF, lufs, read_any  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('out', type=Path)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--seconds', type=float, default=120)
    a = ap.parse_args()
    pal = json.loads((ROOT / 'src/sound/palette.json').read_text())
    sched = json.loads(subprocess.run(['node', str(HERE / 'ambient-schedule.ts'), str(a.seed), str(a.seconds)],
                                      capture_output=True, text=True, check=True, cwd=ROOT).stdout)
    scene = pal['sprites']['scene']
    x, sr = read_any(ROOT / 'public/sound' / scene['file'])
    samples = {}
    for name, s in pal['piano_samples'].items():
        off, dur = scene['map'][name]
        samples[name] = (s['midi'], x[int(off / 1000 * sr) : int((off + dur) / 1000 * sr)])
    out = np.zeros(int(sr * (a.seconds + 8)))
    for n in sched['notes']:
        name = min(samples, key=lambda k: abs(n['pitch'] - samples[k][0]))
        base, y = samples[name]
        rate = 2 ** ((n['pitch'] - base) / 12)
        t = np.arange(int(len(y) / rate)) * rate
        z = np.interp(t, np.arange(len(y)), y) * n['gain']
        i = int(n['time'] * sr)
        m = min(len(z), len(out) - i)
        out[i : i + m] += z[:m]
    out = out[: int(sr * a.seconds)]
    k = int(sr * 3)
    out[-k:] *= np.linspace(1, 0, k) ** 2          # the last notes fade with the end of the file
    a.out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([FF, '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame',
                    '-b:a', '96k', '-map_metadata', '-1', str(a.out)], input=out.astype('<f4').tobytes(), check=True)
    peak = 20 * np.log10(np.abs(out).max() + 1e-12)
    print(json.dumps({'file': a.out.name, 'seconds': a.seconds, 'seed': a.seed, 'notes': len(sched['notes']),
                      'motifs': [n['motif'] for i, n in enumerate(sched['notes']) if i == 0 or sched['notes'][i - 1]['motif'] != n['motif'] or sched['notes'][i - 1]['time'] + 8 < n['time']],
                      'integrated_lufs': round(lufs(out, sr), 1), 'peak_dbfs': round(float(peak), 1)}))


if __name__ == '__main__':
    sys.exit(main())
