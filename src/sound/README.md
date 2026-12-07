# sound

Very little, very quiet: you should notice that the page lives and breathes, not that it works. Reading is silent: nothing sounds on hover, on a link or button, or when a city scrolls into view. Nothing is created or fetched before the first click; the preference ("sound on/off", the footer switch, itself silent) lives in localStorage.

What remains, and when:

- `stone` (made in code, `tones.ts`): the great circle's ring settling into a new position while the reader turns it, at most once every 700 ms however fast it is turned. C#3 with its octave and the bowl mode (x2.76), each a pair of sines a few cents apart, 120 ms raised-cosine attack, 1.2 s, low-pass 900 Hz. Measured: peak -32 dBFS. The ring still sends `tick_1..3` / `clack`; they play `stone`.
- `wake` (made in code): the hidden circuit waking (`src/circuit/sound.ts`, once per waking; nothing else the circuit names is heard). An open fifth F#2 + C#3 with octave and bowl partials, 0.8 s attack, 5.2 s, low-pass 1100 Hz. Peak -27 dBFS.
- `bell`: one far stroke of a great bell (strike A3), the cathedral. Peak -17.4 dBFS: the loudest sound of the site, and everything else stays under it.
- `rocket`: the sky scene's soft low rise, played 6 dB down (peak -25.5 dBFS).
- `piano`: the sky music only. `startAmbient()` / `stopAmbient()` (ambient.ts): fragments of one to five piano notes in F# Dorian, long silences; generated, never a track. It starts only when the sky fills 85% of the window for 8 s (`sky-gate.ts`), fades in from silence over 10 s (as the square of time), its first phrase waits 3-6 s and its first phrases are played softer; it fades out over 3 s when the reader leaves (below 70%) or hides the tab.
- `public/sound/scene.mp3` (80 kbps CBR, 318 KB): piano (three samples), bell, rocket. Fetched right after the first click, so a bell struck by that very click is heard once the file has arrived (a sound asked for by a press is remembered for 2.5 s).
- Levels are baked into the file (gain 1, the rocket 0.5). `palette.json` holds the slice map, limits and, per sound, how it was made and its measurements.

Regenerate scene.mp3 (needs ffmpeg with libmp3lame; earshot renders from code, the same command gives the same take):

    python3 -m venv /tmp/earshot-venv && /tmp/earshot-venv/bin/pip install "earshot @ git+https://github.com/Leonxlnx/earshot" numpy scipy soundfile
    /tmp/earshot-venv/bin/python -I tools/sound/build.py --venv /tmp/earshot-venv
    /tmp/earshot-venv/bin/python -I tools/sound/measure.py --palette src/sound/palette.json --decode public/sound

(The file in the repo is the earlier build with the unused train cut off by a lossless frame copy; build.py no longer makes the train, the interface clicks or ui.wav.)

Audition page: `node tools/sound/lab/build-lab.mjs OUT` (writes index.html, lab.js, sprites.js; works from the file system), and
`python -I tools/sound/render_ambient.py OUT/sky-music-2min.mp3 > OUT/sky-music.json` for two minutes of sky music offline.

Made with earshot 1.0.0 (https://github.com/Leonxlnx/earshot): its upright-piano, church-bell and rocket models are resynthesis parameters analysed from CC0 recordings (credits in earshot/data/*/CREDITS.md); no audio is downloaded.
Engine: `engine.ts` (one AudioContext after the first click, sprites, tones, channels that fade, the mute switch); `index.ts` is the site's API.
In HTML: `<button data-sound-toggle hidden></button>`; the engine unhides it when Web Audio exists and writes its label.
