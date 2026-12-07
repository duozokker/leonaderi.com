# sound

Tiny, optional, quiet. Nothing is created or fetched before the first click; the preference ("sound on/off") lives in localStorage.
Noble, metallic, miniature: fine clockwork for the interface, and now and then one note of an old, slightly detuned upright piano in a large dark room.

- `tick_1..3` (36 ms): one tooth of fine clockwork, three slightly different teeth. `data-sound="hover"` plays one (fine pointers only); code calls `play('tick_2')` when the ring is dragged a tooth. Every tick is detuned up to 18 cents at random; the family has two voices and a 45 ms cooldown.
- `clack` (110 ms): a heavier latch, for the ring reversing. `select` (170 ms, a click and a faint brass tine) on links; `toggle` (80 ms, click-clack) on switches.
- `piano`: one pp note of an upright, three strings a few cents apart, a 5 s dark tail. `play('piano', { rate })`, with `pentatonic(step)` (A B C# E F# from A3). It is three samples (C3, A3, C5); the nearest is picked, so no note moves more than about nine semitones.
- `bell`: one far stroke of a great bell (strike A3), the cathedral across the town. `rocket`: a soft low rise. `train`: a soft distant pass.
- `startAmbient()` / `stopAmbient()`: the sky music (ambient.ts). Fragments of one to five piano notes in F# Dorian, long silences; generated, never a track. Stop lets notes ring out.
- `public/sound/ui.wav` (16-bit mono 32 kHz, 44 KB) loads after the first click; `scene.mp3` (80 kbps CBR, 363 KB) when a scene sound or the sky music first asks for it.
- Levels are baked into the files (every gain is 1): peaks from -30 dBFS (ticks) to -14 dBFS (piano). `palette.json` holds the slice map, limits and, per sound, how it was made and its measurements.

Regenerate (needs ffmpeg with libmp3lame; earshot renders from code, the same command gives the same take):

    python3 -m venv /tmp/earshot-venv && /tmp/earshot-venv/bin/pip install "earshot @ git+https://github.com/Leonxlnx/earshot" numpy scipy soundfile
    /tmp/earshot-venv/bin/python -I tools/sound/build.py --venv /tmp/earshot-venv
    /tmp/earshot-venv/bin/python -I tools/sound/measure.py --palette src/sound/palette.json --decode public/sound

Audition page: `node tools/sound/lab/build-lab.mjs OUT` (writes index.html, lab.js, sprites.js; works from the file system), and
`python -I tools/sound/render_ambient.py OUT/sky-music-2min.mp3 > OUT/sky-music.json` for two minutes of sky music offline.

Made with earshot 1.0.0 (https://github.com/Leonxlnx/earshot): its upright-piano, church-bell and train/rocket models are resynthesis parameters analysed from CC0 recordings (credits in earshot/data/*/CREDITS.md); no audio is downloaded. The clockwork is modal synthesis in tools/sound/build.py.
Engine: `ui-sound.ts`, ported from the Trawl dither theme; `index.ts` is the site's API.
In HTML: `<button data-sound-toggle hidden></button>`; the engine unhides it when Web Audio exists and writes its label.
