# Portfolio ASCII

Use Node.js 20.9 or later. From the repository root, install once with `npm ci --prefix tools/ascii`. The commands run offline and require a local fixed-advance TTF, OTF or WOFF2 covering all 95 printable ASCII characters.

```sh
font=tools/ascii/fonts/JetBrainsMono-Regular.ttf
node tools/ascii/convert.mjs plate.png --cols 80 --font "$font" --line-height 1 --out scene.txt
node tools/ascii/render.mjs scene.txt --font "$font" --line-height 1 --out scene.png
node tools/ascii/sheet.mjs scene.png other.png --cols 2 --out sheet.png
npm --prefix tools/ascii test
```

| Converter option | Effect |
| --- | --- |
| `--cols N` | Required grid width. Row count follows the image and the font's measured cell proportions. |
| `--font PATH` | Required font file. |
| `--line-height N` | Unitless line height, default `1.2`. Match this in the preview and site CSS. |
| `--rows N` | Set an explicit grid height for placement on a shared baseline. Omit to keep the aspect ratio. |
| `--mode line\|tone\|mixed\|engraving` | Contour-led, density-led, combined contour and tone, or stable tonal fields for architecture. Default `mixed`. |
| `--charset VALUE` | A preset (`restrained`, `engraving`, `line`, `tone`, `ascii`) or literal printable ASCII. Space is always available. |
| `--contrast N` | Local contrast for `engraving`, default `0.42`. |
| `--gamma N` | Ink curve, default `0.85`. Lower values bring out pale strokes. |
| `--white N` | Luminance at or above this value is paper. Default `240` on a 0–255 scale. |
| `--crop x,y,w,h` | Source pixel coordinates after EXIF orientation. |
| `--trim` | Remove surrounding empty rows and the common left margin. Trailing spaces are always removed. |
| `--grid 6\|15` | Six staggered zones by default, or a finer 3×5 comparison grid. |
| `--out PATH` | Write to a file. Standard output is the default. |

`render.mjs` takes `--font`, `--line-height`, `--size` (default `14`), `--ink` (default `#111`), `--paper` (default `#fff`), and `--out` (default replaces the `.txt` extension with `.png`). It uses fixed advances, fractional glyph positions and a baseline centered by the font metrics. Font rasterization and hinting can differ across browsers. For matching browser layout, give the `pre` the same font and line height with `white-space: pre; letter-spacing: 0; font-kerning: none; font-variant-ligatures: none; font-feature-settings: "calt" 0, "liga" 0, "kern" 0`. Keep consecutive spaces and pad rows at the consumer if needed.

`sheet.mjs` captions PNGs by filename and takes `--cols` (default `3`), `--width` (tile width, default `560`) and `--out` (default `contact-sheet.png`).

## Panoramas and sprites

```sh
node tools/ascii/panoramas.mjs /path/to/plates
```

The composition script assembles the city, vehicle, rocket and logo plates listed in [the provenance file](../../art/PROVENANCE.json), then writes the ASCII, manifest and previews under `art/`. Scene dimensions include the empty sky and reserved reflection rows. The site can right-pad lines to the width in the manifest.

The engraving matcher samples a fixed grid so layers align with the skyline and deck coordinates. Local contrast separates recesses from highlights. Glyph density sets the tone, with sub-cell structure and stroke direction guiding glyph choice near edges. The neighborhood check drops weak, isolated noise and favors vertical strokes along narrow upright lines.

## Matching in the line, tone and mixed modes

1. Orient and crop the input, composite transparency onto white and read grayscale.
2. Scale to the sampling grid, threshold paper and apply the ink gamma curve.
3. Compute rows as `round(cols × H/W × advance/(fontSize × lineHeight))`, with a minimum of one.
4. Rasterize the candidate glyphs into that cell geometry using their unshaped outlines.
5. Measure blurred ink in staggered 2×3 zones or a finer 3×5 grid.
6. Use neighboring edge samples to sharpen directional contrast in the zone vectors.
7. Keep background cells as spaces and shortlist candidates by shape and density.
8. Compare blurred pixels at up to one sample pixel of shift, with a penalty for shifting.
9. Favor strokes on borders and punctuation density in interiors according to the selected mode.
10. Try nine grid offsets, penalize clipped ink and keep the lowest-error grid.

## Reproduce the plates and comparison sheet

```sh
plates=/tmp/claude-1000/-home-leo-leonaderi-com/565967f6-7cf0-4a8d-86a9-39b5b0c13b84/scratchpad/plates
npm --prefix tools/ascii run generate -- "$plates"
```

The generator uses the 14 source PNGs, finds a padded subject crop for each, and applies the per-scene mode and gamma settings in [generate.mjs](./generate.mjs). It writes 42 text files, 42 PNGs, `contact-{120,80,56}.png` and `font-sheet.png`. Pass `--only fonts` or `--only scenes` to rebuild one group, or `--out DIR` to write elsewhere.

## Font results

Commit Mono at `1.0` had the tightest joins. Its vertical and diagonal glyphs span 960 of 1,000 units vertically, leaving a 0.04 em vertical gap. JetBrains Mono leaves 0.06 em and gave the clearest overall scene previews at `1.0`, which is what the batch uses. Horizontal and diagonal joins still show small gaps, and `1.15` and `1.3` make vertical joins more visibly dashed.

JetBrains Mono also gave the most even coverage for the punctuation ramp ` .,:;-_~=+*` at `1.0`. Its normalized RMS error to the nearest available tone was 4.29%, compared with Geist 4.74%, IBM Plex 4.89%, Commit 5.32% and Departure 7.12%. The measurement uses each font's own range from space to the densest glyph. JetBrains also had the widest absolute range on that ramp (15.81% of cell area).

Metrics are in the bundled font's design units. The reported ascent and descent agree between `hhea` and `OS/2` typo metrics for these files. All five have zero line gap.

| Font | Units/em | Advance | Ascent | Descent | GSUB behavior |
| --- | ---: | ---: | ---: | ---: | --- |
| Geist Mono | 1000 | 600 | 1005 | −295 | No `calt` or `liga`. Optional `ss11` and `frac` can change ASCII sequences. |
| IBM Plex Mono | 1000 | 600 | 1025 | −275 | No `calt` or `liga`. Optional features include `frac` and `zero`. |
| JetBrains Mono | 1000 | 600 | 1020 | −300 | `calt` substitutes sequences including `->`, `==`, `//` and `---`. |
| Commit Mono | 1000 | 600 | 900 | −200 | `calt` adjusts glyphs in sequences including `//`, `::` and `\|\|\|`. |
| Departure Mono | 550 | 350 | 550 | −150 | No `calt` or `liga`. Optional features include `frac`. Previewed at 11 px to suit its pixel outlines. |

Six zones kept more straight runs in the cathedral and Rosendom and more carriage breaks in the train previews. Fifteen zones sometimes traced curves more closely, but broke up more of those runs. At 80 columns, recognizable features include the cathedral towers, Brandenburg Gate columns, Löwentor piers and Rosendom dome. Fine façade detail, lion sculptures and foliage still dissolve into texture. At 100 columns the train profiles and carriage divisions read, with wheels and dense glazing still merging. At 56 columns, the shallow trains and long city scenes are mostly silhouettes.

## Font licenses

All five fonts are bundled under the SIL Open Font License 1.1. The accompanying license files under `fonts/` retain each font's copyright notice.

| Font | Source | License |
| --- | --- | --- |
| Geist Mono | [Official v1.9.2 release](https://github.com/vercel/geist-font/releases/tag/v1.9.2) | [OFL](./fonts/GeistMono-OFL.txt) |
| IBM Plex Mono | [Google Fonts](https://github.com/google/fonts/tree/main/ofl/ibmplexmono) | [OFL](./fonts/IBMPlexMono-OFL.txt) |
| JetBrains Mono | [Official v2.304 release](https://github.com/JetBrains/JetBrainsMono/releases/tag/v2.304) | [OFL](./fonts/JetBrainsMono-OFL.txt) |
| Commit Mono | [Official v1.143 release](https://github.com/eigilnikolajsen/commit-mono/releases/tag/v1.143) | [OFL](./fonts/CommitMono-OFL.txt) |
| Departure Mono | [Official v1.500 release](https://github.com/rektdeckard/departure-mono/releases/tag/v1.500) | [OFL](./fonts/DepartureMono-OFL.txt) |
