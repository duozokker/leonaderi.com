#!/usr/bin/env python3
"""Build the site's sound sprite (public/sound/scene.mp3) and src/sound/palette.json.

    python3 -m venv /tmp/earshot-venv
    /tmp/earshot-venv/bin/pip install "earshot @ git+https://github.com/Leonxlnx/earshot" numpy scipy soundfile
    /tmp/earshot-venv/bin/python -I tools/sound/build.py --venv /tmp/earshot-venv [--keep out/]

Rendered from code; no audio file is downloaded: earshot (the owner's tool) renders the piano (its upright-piano
model, played pp), the bell and the rocket; the same command gives the same take. Then plain edits: detuned strings,
filters, a synthetic room. (The interface clockwork and ui.wav are gone: reading the page is silent. The great
circle's tones are synthesised in the browser, src/sound/tones.ts. The train was dropped: nothing played it.)

Every level is baked into the files (gain 1 in the palette): what measure.py reports is what plays.
Outputs: public/sound/scene.mp3 and src/sound/palette.json.
Needs ffmpeg with libmp3lame on PATH (or --ffmpeg).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from measure import measure  # noqa: E402

SR = 32000
MP3_KBPS = 80
SCENE_LEAD, SCENE_GAP, SCENE_MARGIN = 250, 300, 40  # ms: every scene slice carries 40 ms of silence either side
PIANO_NOTE = dict(note='A3', hz=220.0)
# the piano is three samples of the same chain; play('piano', { rate }) picks the nearest, so no note is moved by
# more than about nine semitones. MIDI note numbers.
PIANO_SAMPLES = {'piano_low': dict(note='C3', midi=48), 'piano': dict(note='A3', midi=57), 'piano_high': dict(note='C5', midi=72)}

# ------------------------------------------------------------------------------------------------- dsp helpers


def resample(x: np.ndarray, sr_from: int, sr_to: int = SR) -> np.ndarray:
    if sr_from == sr_to:
        return x
    g = np.gcd(sr_from, sr_to)
    return signal.resample_poly(x, sr_to // g, sr_from // g)


def sos(kind: str, hz: float, order: int = 2, sr: int = SR):
    return signal.butter(order, hz / (sr / 2), kind, output='sos')


def filt(x: np.ndarray, hp: float | None = None, lp: float | None = None, order: int = 2, sr: int = SR) -> np.ndarray:
    if hp:
        x = signal.sosfilt(sos('high', hp, order, sr), x)
    if lp:
        x = signal.sosfilt(sos('low', lp, order, sr), x)
    return x


def fade(x: np.ndarray, in_ms: float, out_ms: float, sr: int = SR) -> np.ndarray:
    """raised-cosine fades; the first and the last sample end exactly at zero"""
    x = x.copy()
    a, b = int(sr * in_ms / 1000), int(sr * out_ms / 1000)
    if a:
        x[:a] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    if b:
        x[-b:] *= 0.5 + 0.5 * np.cos(np.pi * (np.arange(b) + 1) / b)
    x[0] = 0.0
    x[-1] = 0.0
    return x


def peak_db(x: np.ndarray) -> float:
    return float(20 * np.log10(np.abs(x).max() + 1e-12))


def to_peak(x: np.ndarray, db: float) -> np.ndarray:
    return x * 10 ** ((db - peak_db(x)) / 20)


def onset(x: np.ndarray, thr: float = 0.05) -> int:
    return int(np.argmax(np.abs(x) > np.abs(x).max() * thr))


def detune(x: np.ndarray, cents: float) -> np.ndarray:
    """the same take played `cents` sharper (resampled, cubic), length kept by zero padding"""
    r = 2 ** (cents / 1200)
    t = np.arange(len(x)) * r
    i = np.floor(t).astype(int)
    f = t - i
    xp = np.concatenate([[0.0], x, np.zeros(int(len(x) * (r - 1)) + 4 if r > 1 else 3)])
    p0, p1, p2, p3 = xp[i], xp[i + 1], xp[i + 2], xp[i + 3]
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))


def room(dur_s: float, rt: tuple[float, float, float], predelay_ms: float, seed: int, sr: int = SR) -> np.ndarray:
    """a synthetic impulse response: decaying noise in three bands (below 500 Hz, 500-2500 Hz, above), each with
    its own RT60 (low, mid, high), so the tail darkens as it dies; a 12 ms build-up; unit energy"""
    rng = np.random.default_rng(seed)
    n = int(sr * dur_s)
    t = np.arange(n) / sr
    noise = rng.standard_normal(n)
    lo = signal.sosfiltfilt(sos('low', 500, 4, sr), noise)
    hi = signal.sosfiltfilt(sos('high', 2500, 4, sr), noise)
    mid = noise - lo - hi
    ir = sum(b * np.exp(-6.9078 * t / r) for b, r in zip((lo, mid, hi), rt))
    ir *= 1 - np.exp(-t / 0.012)
    ir /= np.sqrt((ir ** 2).sum())
    return np.concatenate([np.zeros(int(sr * predelay_ms / 1000)), ir])


def reverb(x: np.ndarray, ir: np.ndarray, wet_db: float, dry: float = 1.0) -> np.ndarray:
    """dry + wet, the wet set `wet_db` from the dry's energy (positive: more room than direct sound)"""
    wet = signal.fftconvolve(x, ir)
    wet *= np.sqrt((x ** 2).sum() / ((wet ** 2).sum() + 1e-20)) * 10 ** (wet_db / 20)
    y = wet.copy()
    y[: len(x)] += dry * x
    return y


def trim_tail(x: np.ndarray, below_db: float, fade_ms: float, sr: int = SR) -> np.ndarray:
    """cut where the 20 ms envelope has fallen `below_db` under its peak for good, fading out over the last fade_ms"""
    n = int(sr * 0.02)
    k = len(x) // n
    e = 20 * np.log10(np.sqrt((x[: k * n].reshape(k, n) ** 2).mean(1)) + 1e-12)
    above = np.nonzero(e > e.max() - below_db)[0]
    end = min(len(x), (above[-1] + 1) * n + int(sr * fade_ms / 1000) // 2)
    return fade(x[:end], 0, fade_ms, sr)


# ------------------------------------------------------------------------------------------- clockwork (modal)


# --------------------------------------------------------------------------------------------- earshot sounds


def earshot(venv: Path, work: Path, name: str, args: list[str], n: int, take: int) -> tuple[np.ndarray, int]:
    out = work / f'{name}.wav'
    subprocess.run([str(venv / 'bin' / 'earshot'), 'make', *args, '--n', str(n), '--mono', '-o', str(out)],
                   cwd=HERE, check=True, capture_output=True)
    x, sr = sf.read(work / f'{name}_{take}.wav', dtype='float64')
    return (x.mean(1) if x.ndim > 1 else x), sr


def piano(x: np.ndarray, sr: int) -> np.ndarray:
    """an old upright: three strings a few cents apart (the beating of a piano long out of tune), the hammer
    softened, the top rolled off; then a dark room with a long tail (RT60 5.2 s low, 4.2 s mid, 1.6 s high)"""
    x = x[max(0, onset(x) - int(sr * 0.004)) :]
    strings = 1.0 * x + 0.85 * detune(x, -4.0) + 0.7 * detune(x, +5.5)
    y = filt(strings, hp=55, lp=2800, sr=sr)
    y = fade(y, 14, 0, sr)                       # felt: no hard hammer edge
    y = resample(y, sr)
    y = np.concatenate([y, np.zeros(int(SR * 0.1))])
    y = reverb(y, room(6.5, (5.2, 4.2, 1.6), 32, seed=7), wet_db=+1.5, dry=0.8)
    return trim_tail(y, 62, 1400)


def bell(x: np.ndarray, sr: int) -> np.ndarray:
    """a great bell heard from across the town: the strike blunted by distance, air taking the highs (low-pass
    1.4 kHz), and more stone and street echo than direct sound"""
    x = x[max(0, onset(x) - int(sr * 0.004)) :]
    y = filt(x, hp=60, lp=1400, sr=sr)
    y = fade(y, 22, 0, sr)
    y = resample(y, sr)
    y = reverb(y, room(5.0, (3.6, 2.6, 1.1), 70, seed=11), wet_db=+4.0, dry=0.6)
    return trim_tail(y[: int(SR * 6.2)], 48, 1800)


def passby(x: np.ndarray, sr: int, hp: float, lp: float, fade_in: float, fade_out: float) -> np.ndarray:
    y = resample(filt(x, hp=hp, lp=lp, sr=sr), sr)
    return fade(y, fade_in, fade_out)


# ------------------------------------------------------------------------------------------------- the palette
# peak: the sample peak each sound is set to (dBFS). Everything sits at -14 dBFS or lower. gain 1 everywhere but
# the rocket (played 6 dB down, under the bell): the levels are in the files.
SOUNDS = {
    **{name: dict(sprite='scene', peak=-14, lufs=-31.3, design=f'note/felt_piano (upright, pp, {v["note"]})',
                  make=['--sound', 'note/felt_piano', '--pitch', v['note'], '--energy', '-1'], n=3, take=1,
                  edits='strings at 0, -4 and +5.5 cents (1 : 0.85 : 0.7), band 55-2800 Hz, 14 ms fade-in, room RT60 5.2/4.2/1.6 s, 32 ms pre-delay, wet +1.5 dB over dry, tail cut at -62 dB with a 1.4 s fade')
       for name, v in PIANO_SAMPLES.items()},
    'bell': dict(sprite='scene', peak=-17, design='note/church_bell (strike A3)', make=['--sound', 'note/church_bell', '--pitch', 'A3'], n=2, take=1,
                 edits='band 60-1400 Hz, 22 ms fade-in, room RT60 3.6/2.6/1.1 s, 70 ms pre-delay, wet +4 dB over dry, tail cut at -60 dB with a 1.5 s fade'),
    'rocket': dict(sprite='scene', peak=-19, design='recipe/rocket_soft', make=['--recipe', 'recipes/rocket_soft.json'], n=3, take=3,
                   edits='band 40-900 Hz, fade 300/900 ms'),
}
GAINS = {n: (0.5 if n == 'rocket' else 1.0) for n in SOUNDS}
LIMITS = {
    'piano': dict(voices=6, cooldown_ms=250),   # the sky music schedules its notes (`when`), so it skips cooldowns
    'piano_low': dict(voices=6, cooldown_ms=250),
    'piano_high': dict(voices=6, cooldown_ms=250),
    'bell': dict(voices=1, cooldown_ms=4000),
    'rocket': dict(voices=1, cooldown_ms=4000),
}
MASTER = 1.0


def lay_out(names: list[str], clips: dict[str, np.ndarray], lead: int, gap: int, margin: int):
    """the sprite samples and name -> [offset_ms, duration_ms]; every boundary falls on a whole millisecond"""
    ms = SR // 1000
    parts, slices = [np.zeros(lead * ms)], {}
    pos = lead * ms
    for n in names:
        c = clips[n]
        c = np.concatenate([c, np.zeros((-len(c)) % ms)])
        slices[n] = [pos // ms - margin, len(c) // ms + 2 * margin]
        parts += [c, np.zeros(gap * ms)]
        pos += len(c) + gap * ms
    parts[-1] = np.zeros((lead if margin else 0) * ms)
    return np.concatenate(parts), slices


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--venv', required=True, type=Path, help='a venv with earshot installed')
    ap.add_argument('--ffmpeg', default=shutil.which('ffmpeg') or 'ffmpeg')
    ap.add_argument('--keep', type=Path, help='also write every mastered sound (wav) into this folder')
    a = ap.parse_args()
    ff = a.ffmpeg
    ver = subprocess.run([str(a.venv / 'bin' / 'earshot'), '--version'], capture_output=True, text=True).stdout.strip()
    commit = subprocess.run([str(a.venv / 'bin' / 'python'), '-I', '-c',
                             "import json,glob,sys;p=glob.glob(sys.prefix+'/lib/python*/site-packages/earshot-*.dist-info/direct_url.json');"
                             "print(json.load(open(p[0]))['vcs_info']['commit_id'] if p else 'unknown')"],
                            capture_output=True, text=True).stdout.strip()

    clips: dict[str, np.ndarray] = {}
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for name, p in SOUNDS.items():
            x, sr = earshot(a.venv, work, name, p['make'], p['n'], p['take'])
            y = {'piano': lambda: piano(x, sr), 'piano_low': lambda: piano(x, sr), 'piano_high': lambda: piano(x, sr), 'bell': lambda: bell(x, sr),
                 'rocket': lambda: passby(x, sr, 40, 900, 300, 900)}[name]()
            y = to_peak(y, p['peak'])
            if 'lufs' in p:                      # the piano samples: one loudness, the peak only a ceiling
                y = y * 10 ** ((p['lufs'] - measure(y, SR)['lufs']) / 20)
                y = to_peak(y, min(p['peak'], peak_db(y)))
            y[0] = y[-1] = 0.0
            clips[name] = y

        sc, sc_map = lay_out(list(SOUNDS), clips, SCENE_LEAD, SCENE_GAP, SCENE_MARGIN)

        out = ROOT / 'public' / 'sound'
        out.mkdir(parents=True, exist_ok=True)
        tmp_wav = work / 'scene.wav'
        sf.write(tmp_wav, sc, SR, subtype='PCM_16')
        subprocess.run([ff, '-y', '-loglevel', 'error', '-i', str(tmp_wav), '-ac', '1', '-ar', str(SR), '-c:a', 'libmp3lame',
                        '-b:a', f'{MP3_KBPS}k', '-write_xing', '1', '-map_metadata', '-1', str(out / 'scene.mp3')], check=True)
        if a.keep:
            a.keep.mkdir(parents=True, exist_ok=True)
            for n, y in clips.items():
                sf.write(a.keep / f'{n}.wav', y, SR, subtype='PCM_16')

    report = {}
    for name, p in SOUNDS.items():
        m = measure(clips[name], SR)
        made = ' '.join(['earshot', 'make', *p['make'], '--n', str(p['n']), '--mono', '-o', f'{name}.wav']) + f'   # take {p["take"]}'
        report[name] = dict(sprite=p['sprite'], design=p['design'], made=made,
                            **({'edits': p['edits']} if 'edits' in p else {}),
                            duration_ms=m['dur_ms'], peak_dbfs=m['peak_db'], lufs=m['lufs'], centroid_hz=m['centroid_hz'],
                            slice_ms=sc_map[name])
        print(f'{name:8s} {m["dur_ms"]:7.1f} ms  peak {m["peak_db"]:6.1f}  {m["lufs"]:6.1f} LUFS  centroid {m["centroid_hz"]:5d} Hz')

    palette = {
        'earshot': {'version': ver.replace('earshot', '').strip() or ver, 'commit': commit, 'repo': 'https://github.com/Leonxlnx/earshot'},
        'master': MASTER,
        'piano_base': PIANO_NOTE,
        'piano_samples': PIANO_SAMPLES,
        'sprites': {
            'scene': {'file': 'scene.mp3', 'format': f'MP3, {MP3_KBPS} kbps CBR, {SR} Hz, mono', 'bytes': (out / 'scene.mp3').stat().st_size,
                      'duration_ms': round(len(sc) / SR * 1000),
                      'note': f'slices carry {SCENE_MARGIN} ms of silence either side; {SCENE_GAP} ms of silence between sounds',
                      'map': sc_map},
        },
        'gains': GAINS,
        'limits': LIMITS,
        'sounds': report,
    }
    (ROOT / 'src' / 'sound' / 'palette.json').write_text(json.dumps(palette, indent=2) + '\n')
    print('scene.mp3', palette['sprites']['scene']['bytes'], 'bytes')


if __name__ == '__main__':
    sys.exit(main())
