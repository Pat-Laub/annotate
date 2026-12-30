# annotate

Freehand annotation for Quarto reveal.js decks, as an extension: pen,
highlighter, text boxes, lasso selection, eraser, and per-slide persistence in
the browser's localStorage.

```yaml
format:
  lecture-slides-revealjs:
    filters: [annotate]
    theme: [..., _extensions/Pat-Laub/annotate/annotate.scss]
```

It works in Quarto 1 and Quarto 2: the filter writes the scripts and their
options into the end of the page, rather than using `revealjs-plugins`, which
Quarto 2 ignores.

`annotate.scss` is a theme layer rather than a stylesheet because it
needs the deck's own `$mainColor` and `$link-color`. Every size in it is in
authored page units: the stage is scaled to the window as one rectangle, so a
length meant for a browser-sized page comes out at a fraction of everything
beside it.

## Options

These are the defaults:

```yaml
    annotate:
      tools: closed         # `open` puts the tools in hand from the start
      pages: false          # grow a blank page by navigating past the last slide
      dock: right           # where the tool rail starts: right, left, top or bottom
      penWidth: 1.7         # starting nib width, in slide coordinates
      laserWidth: 5         # width of the laser trail
      delay: 20             # how long a viewer holds each packet before drawing it
      pdf: generate         # how the annotated PDF is made (below)
      pdfSource: "{deck}.pdf"
    multiplex-relay:
      server: null          # the relay that keeps presenting devices in step
```

A nib width or delay the presenter has already stepped is remembered, and wins
over these.

Page growth is what a blank writing pad is for and exactly wrong in a lecture
deck, so it is off unless a deck asks for it.

`dock` is only where the tool rail starts. Its grip -- the bar at its top, or
its left end when it lies down -- drags it anywhere on the stage, out of the way
of whatever is under it: it lies along the top or bottom once dragged nearer
those than a side, and stands up again beside a side. Pushed at an edge it parks
there. Where it was left is kept per deck in this browser, under
`reveal-ink-dock:<deck path>`, and wins over `dock` from then on.

`pdf: generate` draws the pages in the browser. `overlay` reads a PDF published
beside the deck and writes the ink into it, keeping the deck's own typography;
`{deck}` in `pdfSource` is the deck's path without its extension. `print` has the
browser print reveal's print view of the deck with the ink laid over it, and is
an overlay on an iPad, which prints to A4 regardless. Promises pushed onto
`window.printPending` in the print view are waited for first. A cancelable
`annotate-export` event on the document, with the mode in its detail, comes
before any export.

## Presenting from several devices

With a relay, a deck has two views. A **presenter's** can be open on any number
of devices at once -- an iPad to write on, a phone to change slides, the laptop
on the projector -- and whatever one does, the others show: slides, overview,
ink and laser. The tools, ruled lines and the like stay on the device they were
opened on. A **student's** (`?project`) follows, and offers the way back once
moved off the presenter's slide.

A device that joins catches up without moving anyone. Copies of the ink are
merged, so strokes drawn while two devices were out of touch all survive; ink
goes only when one of them rubs it out.

The page has to be given its credentials, as `window.__multiplex = { role:
'presenter', token }`; following takes none. Without either, the deck opens no
socket and contacts no server. The setting is not under `multiplex` because
Quarto reserves that key for its own plugin.

## Layout

```
_extensions/Pat-Laub/annotate/
    annotate.lua              writes the scripts and their options into a deck
    annotate.js               the tools, the layers and persistence
    annotate-geometry.js      portable, DOM-free geometry
    annotate-model.js         portable pressure, thinning and stroke helpers
    annotate-codec.js         the packed storage format for saved ink
    annotate-pdf.js           dependency-free vector PDF encoder
    annotate-pages.js         grows and deletes blank pages (opt-in)
    multiplex.js              mirrors the presenter's slides and ink elsewhere
    palm-rejection.js         keeps multi-contact palm touches out of reveal swipes
    perfect-freehand.min.js   vendored MIT stroke-shaping library
    annotate.scss             the ink layers, tool panel and corner buttons
index.qmd / no-pages.qmd      fixture decks, with page growth on and off
test/                         DOM-free unit tests (node:test)
tests/                        Playwright, across chromium, firefox and webkit
```

## Colours

The rail and its trays are white by default. A deck can recolour them by
setting these CSS variables, for example inside its own
`@media (prefers-color-scheme: dark)` block: `--ink-panel-bg`,
`--ink-panel-fg`, `--ink-panel-title`, `--ink-panel-muted`,
`--ink-panel-rule`, `--ink-panel-hover`, and `--ink-swatch-ring` (a
`box-shadow` around each colour dot, so a dark ink stays visible on a dark
rail).

## Saved ink

Ink is kept in `localStorage` under `reveal-ink-v8:<deck path>`, and the panel
writes the same structure to a file. A stroke is stored packed by
`annotate-codec.js`: an int32 pair for where it starts, then five bytes a point
— int16 dx, int16 dy in tenths of a page unit, and a byte of pressure in
hundredths — base64'd. That is about 8 bytes a point against the 20 the plain
JSON spent, and it is **exact**: the capture path already rounds x and y to one
decimal and pressure to two, so nothing is lost.

It has to stay exact. Only storage is packed — the multiplex relay and the
in-memory strokes carry the same numbers they always did — so any rounding
introduced here would put an audience's copy of a stroke somewhere other than
the presenter's.

Packing is what paid for switching `flat` off. It existed only to keep saved
ink small, and it did real damage doing it: it takes back a point the stroke
already holds, over and over through the gentle curves handwriting is mostly
made of, so the kept points stop following the pen and the stroke crosses the
curve in straight chords bounded only by `span` — about 13 screen pixels on an
iPad. `pressure` hid it, because each rule declines to drop a point whose
pressure is doing something; with stylus pressure off every point carries a flat
0.5, the guard never fires, and the rule discarded 47% of a real page of
handwriting. It is now `0`, and `test/annotate-model.test.js` keeps a `todo`
test describing the defect, so it is on the record without a permanently
failing suite.

`step` is off too, for a different reason. It is not destructive the way `flat`
is — it only skips an incoming sample, never takes back a kept one — but it is
an economy, and the economy has been paid for twice: packing spends about 8
bytes on a point where the JSON spent 20, and saved ink only has to outlive one
lecture. A deck is written on, exported, and done with; localStorage is the
buffer between those two moments rather than an archive. A heavily annotated
lecture is about 1.8 MB packed with nothing dropped at all, which leaves room
inside the few megabytes an origin gets.

Note that a failed save is currently silent — `annotate.js` swallows the quota
exception — so if that headroom is ever exhausted the ink stops being written
without saying so. Export is the durable path; the relay keeps nothing, and the
recorder in a consuming project is a separate opt-in service.

Version 6 ink is not read. The version is part of the storage key, so an older
deck's ink is not found rather than mis-read, and an exported v6 file is
refused on import.

## Testing

```sh
npm install                      # first time
npx playwright install chromium firefox webkit
npm run render                   # quarto render, into docs/
npm test
npm run render:q2                # the same with Quarto 2, into build/q2/
npm run test:q2
npm run test:ios                 # memory in an iPhone simulator; takes deck addresses too
```

Playwright's output goes to `build/test-results` (`scripts/buildpaths.js`;
`$BUILD_ROOT` overrides).

One thing to know when writing more: drive input through `.ink-surface` rather
than the ink layers — that is the element that actually takes it, and
`tests/support/pad.js` does this.

## Releasing

Raise the version in `_extension.yml` and commit it, then run `release-extension`,
which minifies the scripts and tags the extension's folder on its own as `vX.Y.Z`.
Projects pick the release up with `update-extensions`, and add it the first time with

```sh
git subtree add --prefix=_extensions/Pat-Laub/annotate <repo> <tag> --squash
```
