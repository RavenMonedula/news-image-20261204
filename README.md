# The World in One Day — Friday 4 December 2026

[![news-image-20261204](https://make.fun/badge/news-image-20261204.svg)](https://make.fun/bounty/news-image-20261204)
[![rank](https://make.fun/badge/news-image-20261204/RavenMonedula/news-image-20261204/rank.svg)](https://make.fun/bounty/news-image-20261204)
[![reward](https://make.fun/badge/news-image-20261204/RavenMonedula/news-image-20261204/reward.svg)](https://make.fun/bounty/news-image-20261204)

Entry for the [make.fun news-image-20261204 competition](https://make.fun/bounty/news-image-20261204):
sum up Friday 4 December 2026's world news in one image.

## The image

A 1024×1024 newspaper-style front page on warm cream paper with deep teal
and burnt-orange accents and a left "FRIDAY" rail:

- **Masthead** — "THE WORLD IN ONE DAY" over the huge date
  **FRIDAY 4 DECEMBER 2026**, with the day's three biggest stories as a subline.
- **FRIDAY IN NUMBERS** — 62 · 6.00% · −6,000 · −5.01% · $42,000 · 5.5–3.5.
- **3 heroes** — (1) Kyiv holds a day of mourning for 13 killed;
  (2) India surprises with a half-point rate hike to 6.00%;
  (3) Iran claims three more tankers hit sea mines in Hormuz (CLAIM, attributed,
  with the US Central Command rebuttal).
- **12 mediums** — Papua unrest toll 62, Kim home by dawn train, US payrolls
  −6,000, Kospi −5.01%, Bolton sentenced to six months, Sarov blast kills five,
  Duterte takes the stand, Italy's general strike, Mercosur at a "red line",
  chess Game 9 drawn (Sindarov leads 5.5–3.5), Houthi missile downed over Riyadh,
  Sydney past 40°C.
- **World map** with 15 numbered red pins at the true lon/lat of stories 1–15,
  drawn from real coastline data in `map.json`.
- **THE DAY IN UTC** timeline strip and **ALSO ON FRIDAY** — 20 more stories
  (16–35), each with a status chip.
- **DATE CHECK** footer naming stories deliberately left out because they are
  not 4 December (England flu figures, Europe EUR 112bn study, Nigeria Borno
  IED, "kaitiakitanga", Falcon 9 NROL-132, Monash IVF breach).

Status chips: CONFIRMED (2+ outlets) · OFFICIAL (government/court) · CLAIM
(one side, unverified) · TODAY (scheduled). Drawings are illustrations,
not photographs.

## How it works

`main.ts` (Node 22+) is a pure-TypeScript rasteriser with no dependencies and
no network at runtime. It draws the page into an RGBA buffer and writes a
deterministic PNG to `$MAKEFUN_OUTPUT_DIR/entry.png` (default `./out`).

- Text comes from font atlases bundled in `fonts/` (DejaVu Sans, DejaVu Sans
  Bold, DejaVu Serif Bold rendered to raw alpha atlases + `metrics.json`).
  No system font path is referenced.
- Coastlines come from `map.json` (simplified world country polygons,
  Antarctica dropped), projected equirectangularly with pins at true lon/lat.
- Two runs write byte-identical output.

```sh
node main.ts
# or: MAKEFUN_OUTPUT_DIR=/output node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
