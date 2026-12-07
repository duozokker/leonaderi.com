#!/usr/bin/env python3
"""Build the site's two sound sprites and src/sound/palette.json.

    python3 -m venv /tmp/earshot-venv
    /tmp/earshot-venv/bin/pip install "earshot @ git+https://github.com/Leonxlnx/earshot" numpy scipy soundfile
    /tmp/earshot-venv/bin/python -I tools/sound/build.py --venv /tmp/earshot-venv [--keep out/]

Two sources, both rendered from code; no audio file is downloaded:
  - earshot (the owner's tool) renders the piano (its upright-piano model, played pp), the bell, the rocket and the
    train; the same command gives the same take. Then plain edits: detuned strings, filters, a synthetic room.
  - the clockwork (tick_1..3, clack, select, toggle) is modal synthesis written here: a few decaying inharmonic
    partials of a small brass or steel part, excited by a short pulse, with a grain of contact noise.

Every level is baked into the files (gain 1 in the palette): what measure.py reports is what plays.
Outputs: public/sound/ui.wav (16-bit PCM), public/sound/scene.mp3 and src/sound/palette.json.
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
UI_LEAD, UI_GAP = 20, 40                       # ms: ui.wav is PCM, slices are exact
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


def strike(f1: float, ratios, taus_ms, amps_db, dur_ms: float, width_ms: float = 0.25, noise_db: float = -20,
           noise_ms: float = 0.5, seed: int = 0, sr: int = SR) -> np.ndarray:
    """one contact of a small metal part: partials f1 * ratio, each a decaying sine (tau ms, level dB), convolved
    with a half-sine pulse of width_ms (a harder contact is a narrower pulse), plus a grain of high noise"""
    n = int(sr * dur_ms / 1000)
    t = np.arange(n) / sr
    y = np.zeros(n)
    for r, tau, a in zip(ratios, taus_ms, amps_db):
        f = f1 * r
        if f > 0.45 * sr:
            continue
        y += 10 ** (a / 20) * np.sin(2 * np.pi * f * t) * np.exp(-t / (tau / 1000))
    w = max(2, int(sr * width_ms / 1000))
    pulse = np.sin(np.pi * np.arange(w) / w)
    y = signal.fftconvolve(y, pulse / pulse.sum())[:n]
    rng = np.random.default_rng(seed)
    grain = signal.sosfilt(sos('high', 3000, 2, sr), rng.standard_normal(n)) * np.exp(-t / (noise_ms / 1000))
    y += grain * np.abs(y).max() * 10 ** (noise_db / 20)
    return y


def place(parts: list[tuple[float, np.ndarray]], dur_ms: float, sr: int = SR) -> np.ndarray:
    """mix (start ms, samples) parts into one buffer"""
    out = np.zeros(int(sr * dur_ms / 1000))
    for at, p in parts:
        i = int(sr * at / 1000)
        m = min(len(p), len(out) - i)
        out[i : i + m] += p[:m]
    return out


TOOTH = (1.0, 1.47, 2.09, 2.56, 3.21)          # partial ratios of a small plate-like part (inharmonic)


def tick(variant: int) -> np.ndarray:
    """one tooth of fine clockwork: a bright dry contact and, 2-3 ms later, a softer one (the tooth letting go);
    a faint brass partial rings a little longer under it. The three variants differ in tuning, spacing and colour."""
    f1, gap, ring_hz, seed = [(2650, 2.4, 3520.0, 1), (2760, 3.1, 3951.0, 2), (2560, 2.0, 3322.0, 3)][variant]
    a = strike(f1, TOOTH, (3.2, 2.6, 2.0, 1.6, 1.2), (-2, 0, -2, -4, -6), 34, width_ms=0.09, noise_db=-14, seed=seed)
    b = strike(f1 * 1.18, TOOTH, (2.0, 1.6, 1.3, 1.0, 0.8), (-2, 0, -3, -5, -7), 30, width_ms=0.1, noise_db=-16, seed=seed + 10)
    ring = strike(ring_hz, (1.0, 2.71), (16, 6), (0, -8), 34, width_ms=0.3, noise_db=-60, seed=seed)
    y = place([(0, a), (gap, 0.45 * b), (0, 0.10 * ring)], 36)
    y = filt(y, hp=1200, lp=12000)
    return fade(y, 0, 16)


def clack() -> np.ndarray:
    """a heavier latch falling into place: the pawl strikes (lower, longer), seats 13 ms later, and a darker brass
    partial rings under it for a moment"""
    a = strike(1180, TOOTH, (9, 6, 4, 3, 2), (0, -2, -4, -6, -8), 110, width_ms=0.35, noise_db=-14, seed=21)
    b = strike(1620, TOOTH, (5, 4, 3, 2, 1.5), (0, -3, -5, -7, -9), 90, width_ms=0.3, noise_db=-16, seed=22)
    body = strike(430, (1.0, 2.3), (7, 3), (0, -6), 90, width_ms=0.8, noise_db=-60, seed=23)
    ring = strike(1975.5, (1.0, 2.76), (38, 10), (0, -9), 110, width_ms=0.4, noise_db=-60, seed=24)
    y = place([(0, a), (13, 0.6 * b), (0, 0.35 * body), (0, 0.08 * ring)], 110)
    y = filt(y, hp=280, lp=9000)
    return fade(y, 0, 45)


def select() -> np.ndarray:
    """a link followed: a fine click and a small brass tine (E6) set ringing by it, short and faint"""
    c = strike(2900, TOOTH, (2.8, 2.0, 1.6, 1.2, 0.9), (0, -3, -5, -7, -9), 40, width_ms=0.2, noise_db=-18, seed=31)
    tine = strike(1318.5, (1.0, 2.756, 5.404), (55, 16, 6), (0, -10, -18), 170, width_ms=0.5, noise_db=-60, seed=32)
    y = place([(0, c), (0.4, 0.22 * tine)], 170)
    y = filt(y, hp=600, lp=10000)
    return fade(y, 0, 90)


def toggle() -> np.ndarray:
    """a small switch flipped: click, then 17 ms later the lever's clack, a little lower and fuller"""
    a = strike(3150, TOOTH, (2.5, 2.0, 1.5, 1.2, 0.9), (0, -3, -5, -7, -9), 40, width_ms=0.18, noise_db=-16, seed=41)
    b = strike(1850, TOOTH, (6, 4.5, 3, 2.2, 1.6), (0, -2, -4, -6, -8), 60, width_ms=0.3, noise_db=-15, seed=42)
    body = strike(620, (1.0,), (4,), (0,), 60, width_ms=0.8, noise_db=-60, seed=43)
    y = place([(0, 0.7 * a), (17, b), (17, 0.25 * body)], 80)
    y = filt(y, hp=450, lp=10000)
    return fade(y, 0, 35)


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
# peak: the sample peak each sound is set to (dBFS). Everything sits at -14 dBFS or lower; the clockwork far below
# the piano. gain 1 everywhere: the levels are in the files.
SOUNDS = {
    'tick_1': dict(sprite='ui', peak=-30, make='synth', design='clockwork/tooth', recipe='tick(0): two contacts 2.4 ms apart, partials 2650 Hz x (1, 1.47, 2.09, 2.56, 3.21), tau 1-3 ms; faint A7 brass partial, tau 16 ms'),
    'tick_2': dict(sprite='ui', peak=-31, make='synth', design='clockwork/tooth', recipe='tick(1): contacts 3.1 ms apart, partials from 2760 Hz; faint B7 partial'),
    'tick_3': dict(sprite='ui', peak=-30.5, make='synth', design='clockwork/tooth', recipe='tick(2): contacts 2.0 ms apart, partials from 2560 Hz; faint G#7 partial'),
    'clack': dict(sprite='ui', peak=-25, make='synth', design='clockwork/latch', recipe='clack(): pawl 1180 Hz partials tau 2-9 ms, seat 13 ms later at 1620 Hz, body 430 Hz, faint B6 partial tau 38 ms'),
    'select': dict(sprite='ui', peak=-26, make='synth', design='clockwork/tine', recipe='select(): click from 2900 Hz, brass tine E6 (1318.5 Hz; x2.756, x5.404) tau 55 ms at -13 dB'),
    'toggle': dict(sprite='ui', peak=-25, make='synth', design='clockwork/switch', recipe='toggle(): click from 3150 Hz, lever 17 ms later from 1850 Hz, body 620 Hz'),
    **{name: dict(sprite='scene', peak=-14, lufs=-31.3, design=f'note/felt_piano (upright, pp, {v["note"]})',
                  make=['--sound', 'note/felt_piano', '--pitch', v['note'], '--energy', '-1'], n=3, take=1,
                  edits='strings at 0, -4 and +5.5 cents (1 : 0.85 : 0.7), band 55-2800 Hz, 14 ms fade-in, room RT60 5.2/4.2/1.6 s, 32 ms pre-delay, wet +1.5 dB over dry, tail cut at -62 dB with a 1.4 s fade')
       for name, v in PIANO_SAMPLES.items()},
    'bell': dict(sprite='scene', peak=-17, design='note/church_bell (strike A3)', make=['--sound', 'note/church_bell', '--pitch', 'A3'], n=2, take=1,
                 edits='band 60-1400 Hz, 22 ms fade-in, room RT60 3.6/2.6/1.1 s, 70 ms pre-delay, wet +4 dB over dry, tail cut at -60 dB with a 1.5 s fade'),
    'rocket': dict(sprite='scene', peak=-19, design='recipe/rocket_soft', make=['--recipe', 'recipes/rocket_soft.json'], n=3, take=3,
                   edits='band 40-900 Hz, fade 300/900 ms'),
    'train': dict(sprite='scene', peak=-22, design='recipe/train_far', make=['--recipe', 'recipes/train_far.json'], n=3, take=1,
                  edits='band 110-1200 Hz, fade 600/900 ms'),
}
GAINS = {n: 1.0 for n in SOUNDS}
LIMITS = {
    'tick': dict(voices=2, cooldown_ms=45),      # hover ticks also keep the per-element and per-region cooldowns
    'clack': dict(voices=1, cooldown_ms=120),
    'select': dict(voices=1, cooldown_ms=0),     # select and toggle keep the 150 ms action cooldown
    'toggle': dict(voices=1, cooldown_ms=0),
    'piano': dict(voices=6, cooldown_ms=250),   # the sky music schedules its notes (`when`), so it skips cooldowns
    'piano_low': dict(voices=6, cooldown_ms=250),
    'piano_high': dict(voices=6, cooldown_ms=250),
    'bell': dict(voices=1, cooldown_ms=4000),
    'rocket': dict(voices=1, cooldown_ms=4000),
    'train': dict(voices=1, cooldown_ms=3000),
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
        synth = {'tick_1': lambda: tick(0), 'tick_2': lambda: tick(1), 'tick_3': lambda: tick(2),
                 'clack': clack, 'select': select, 'toggle': toggle}
        for name, p in SOUNDS.items():
            if p['make'] == 'synth':
                y = synth[name]()
            else:
                x, sr = earshot(a.venv, work, name, p['make'], p['n'], p['take'])
                y = {'piano': lambda: piano(x, sr), 'piano_low': lambda: piano(x, sr), 'piano_high': lambda: piano(x, sr), 'bell': lambda: bell(x, sr),
                     'rocket': lambda: passby(x, sr, 40, 900, 300, 900),
                     'train': lambda: passby(x, sr, 110, 1200, 600, 900)}[name]()
            y = to_peak(y, p['peak'])
            if 'lufs' in p:                      # the piano samples: one loudness, the peak only a ceiling
                y = y * 10 ** ((p['lufs'] - measure(y, SR)['lufs']) / 20)
                y = to_peak(y, min(p['peak'], peak_db(y)))
            y[0] = y[-1] = 0.0
            clips[name] = y

        ui_names = [n for n, p in SOUNDS.items() if p['sprite'] == 'ui']
        sc_names = [n for n, p in SOUNDS.items() if p['sprite'] == 'scene']
        ui, ui_map = lay_out(ui_names, clips, UI_LEAD, UI_GAP, 0)
        sc, sc_map = lay_out(sc_names, clips, SCENE_LEAD, SCENE_GAP, SCENE_MARGIN)

        out = ROOT / 'public' / 'sound'
        out.mkdir(parents=True, exist_ok=True)
        sf.write(out / 'ui.wav', ui, SR, subtype='PCM_16')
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
        made = (f'tools/sound/build.py {p["recipe"]}' if p['make'] == 'synth' else
                ' '.join(['earshot', 'make', *p['make'], '--n', str(p['n']), '--mono', '-o', f'{name}.wav']) + f'   # take {p["take"]}')
        report[name] = dict(sprite=p['sprite'], design=p['design'], made=made,
                            **({'edits': p['edits']} if 'edits' in p else {}),
                            duration_ms=m['dur_ms'], peak_dbfs=m['peak_db'], lufs=m['lufs'], centroid_hz=m['centroid_hz'],
                            slice_ms=(ui_map if p['sprite'] == 'ui' else sc_map)[name])
        print(f'{name:8s} {m["dur_ms"]:7.1f} ms  peak {m["peak_db"]:6.1f}  {m["lufs"]:6.1f} LUFS  centroid {m["centroid_hz"]:5d} Hz')

    palette = {
        'earshot': {'version': ver.replace('earshot', '').strip() or ver, 'commit': commit, 'repo': 'https://github.com/Leonxlnx/earshot'},
        'master': MASTER,
        'piano_base': PIANO_NOTE,
        'piano_samples': PIANO_SAMPLES,
        'sprites': {
            'ui': {'file': 'ui.wav', 'format': f'WAV, 16-bit PCM, {SR} Hz, mono', 'bytes': (out / 'ui.wav').stat().st_size,
                   'duration_ms': round(len(ui) / SR * 1000), 'map': ui_map},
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
    print('ui.wav', palette['sprites']['ui']['bytes'], 'bytes;', 'scene.mp3', palette['sprites']['scene']['bytes'], 'bytes')


if __name__ == '__main__':
    sys.exit(main())
