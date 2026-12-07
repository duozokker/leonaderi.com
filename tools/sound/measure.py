#!/usr/bin/env python3
"""Measure sound files (or the slices of a sprite) so they can be checked without ears.

    python3 tools/sound/measure.py a.wav b.wav ...           one row per file
    python3 tools/sound/measure.py --palette src/sound/palette.json --decode public/sound

Per sound: duration, sample peak, integrated loudness (ffmpeg ebur128; short sounds padded to 1 s with silence, so
the numbers compare with each other but read lower than a long sound of the same level), energy-weighted spectral
centroid, DC offset, the first and last sample (a click shows as a large value), the times the envelope takes to fall
20 and 60 dB below its peak, and the strongest spectral peak below 2 kHz (the pitch of a tonal sound).
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

FF = shutil.which('ffmpeg') or 'ffmpeg'


def read_any(path: Path) -> tuple[np.ndarray, int]:
    """decode with ffmpeg to float32 mono at the file's own rate (works for mp3 too)"""
    probe = subprocess.run([FF, '-hide_banner', '-i', str(path)], capture_output=True, text=True).stderr
    m = re.search(r'(\d+) Hz', probe)
    sr = int(m.group(1)) if m else 48000
    raw = subprocess.run([FF, '-v', 'error', '-i', str(path), '-ac', '1', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype='<f4').astype(np.float64), sr


def lufs(x: np.ndarray, sr: int) -> float:
    y = np.zeros(max(sr, len(x) + sr // 10))
    y[: len(x)] = x
    r = subprocess.run([FF, '-hide_banner', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-af', 'ebur128', '-f', 'null', '-'],
                       input=y.astype('<f4').tobytes(), capture_output=True, check=True)
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', r.stderr.decode())
    return float(m[-1]) if m else -70.0


def envelope_db(x: np.ndarray, sr: int, win_ms: float = 5) -> np.ndarray:
    n = max(1, int(sr * win_ms / 1000))
    k = len(x) // n
    if k == 0:
        return np.array([20 * np.log10(np.abs(x).max() + 1e-12)])
    rms = np.sqrt((x[: k * n].reshape(k, n) ** 2).mean(1))
    return 20 * np.log10(rms + 1e-12)


def fall_ms(x: np.ndarray, sr: int, db: float, win_ms: float = 5) -> float:
    """ms from the envelope peak until it stays below peak - db"""
    e = envelope_db(x, sr, win_ms)
    p = int(e.argmax())
    above = np.nonzero(e[p:] > e[p] - db)[0]
    return round(((p + (above[-1] + 1 if len(above) else 0)) * win_ms), 1)


def centroid(x: np.ndarray, sr: int) -> float:
    s = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    f = np.fft.rfftfreq(len(x), 1 / sr)
    return float((s * f).sum() / (s.sum() + 1e-20))


def tonal_peak(x: np.ndarray, sr: int, fmax: float = 2000) -> float:
    n = 1 << int(np.ceil(np.log2(max(len(x), 2))))
    s = np.abs(np.fft.rfft(x * np.hanning(len(x)), n))
    f = np.fft.rfftfreq(n, 1 / sr)
    band = (f > 40) & (f < fmax)
    return float(f[band][s[band].argmax()])


def measure(x: np.ndarray, sr: int) -> dict:
    return dict(
        dur_ms=round(len(x) / sr * 1000, 1),
        peak_db=round(20 * np.log10(np.abs(x).max() + 1e-12), 1),
        lufs=round(lufs(x, sr), 1),
        centroid_hz=round(centroid(x, sr)),
        dc=float(f'{x.mean():.2e}'),
        first=float(f'{abs(x[0]):.1e}'),
        last=float(f'{abs(x[-1]):.1e}'),
        fall20_ms=fall_ms(x, sr, 20),
        fall60_ms=fall_ms(x, sr, 60),
        peak_hz=round(tonal_peak(x, sr), 1),
        clipped=int((np.abs(x) >= 0.999).sum()),
    )


def table(rows: list[tuple[str, dict]]) -> str:
    keys = list(rows[0][1].keys())
    w = max(len(n) for n, _ in rows)
    out = [f'{"sound":{w}s} ' + ' '.join(f'{k:>11s}' for k in keys)]
    for n, r in rows:
        out.append(f'{n:{w}s} ' + ' '.join(f'{str(r[k]):>11s}' for k in keys))
    return '\n'.join(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('files', nargs='*', type=Path)
    ap.add_argument('--palette', type=Path, help='measure the slices a palette.json describes')
    ap.add_argument('--decode', type=Path, help='with --palette: the folder that holds the sprite files')
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()
    rows: list[tuple[str, dict]] = []
    for f in a.files:
        x, sr = read_any(f)
        rows.append((f.name, measure(x, sr)))
    if a.palette:
        p = json.loads(a.palette.read_text())
        for sprite in p['sprites'].values():
            x, sr = read_any(a.decode / sprite['file'])
            for name, (off, dur) in sprite['map'].items():
                i, j = int(round(off / 1000 * sr)), int(round((off + dur) / 1000 * sr))
                rows.append((name, measure(x[i:j], sr)))
    if a.json:
        print(json.dumps(dict(rows), indent=1))
    elif rows:
        print(table(rows))


if __name__ == '__main__':
    sys.exit(main())
