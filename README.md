# annotate

Draw on your Quarto slides while you teach.

![Highlighting a line, circling part of a chart and writing notes on a slide](images/demo.gif)

You get a pen, highlighter, laser pointer, eraser and text boxes, and a lasso to move what you
have drawn. Everything is saved in your browser as you go, and you can download the slides
with your notes as a PDF.

## Getting started

In your project's folder, run

```sh
quarto add Pat-Laub/annotate
```

This also installs [lecture-slides](https://github.com/Pat-Laub/lecture-slides), the slide
format it draws on. Then, at the top of your `.qmd` file:

```yaml
format:
  lecture-slides-revealjs:
    filters: [annotate]
    theme: _extensions/Pat-Laub/annotate/annotate.scss
```

If you have a theme already, list `annotate.scss` after it.

## Using it

Press <kbd>D</kbd>, or the pencil button in the corner, to open the tools.

| Key | Does |
| --- | --- |
| <kbd>D</kbd> | Open or close the drawing tools |
| <kbd>T</kbd> | Laser pointer |
| <kbd>R</kbd> | Ruled lines to write on |
| <kbd>[</kbd> / <kbd>]</kbd> | Thinner / thicker |
| <kbd>⌘Z</kbd> / <kbd>Ctrl+Z</kbd> | Undo |
| <kbd>C</kbd> | Show or hide the corner buttons |

- Drag the tools by the bar at the top to move them out of the way.
- The **•••** button has the rest: clear the slide, download a PDF, and export or import
  your notes.

**Export anything you want to keep.** Notes are saved only in the browser you drew them in,
which has room for a few megabytes. The tools show a warning if it fills up.

## Options

These are the defaults:

```yaml
    annotate:
      tools: closed         # `open` starts with the tools out
      pages: false          # `true` adds a blank page when you go past the last slide
      dock: right           # where the tools start: right, left, top or bottom
      penWidth: 1.7         # pen width to start with
      laserWidth: 5         # width of the laser's trail
      delay: 20             # how long a viewer holds each update before drawing it
      pdf: generate         # how the PDF is made: generate, overlay or print
      pdfSource: "{deck}.pdf"
    multiplex-relay:
      server: null          # for presenting from several devices
```

The browser remembers a width, delay or tool position that you change, and uses it instead
of these.

The PDF can be made in three ways:

- **`generate`** draws the pages itself.
- **`overlay`** writes your notes onto a PDF you have published beside the slides
  (`pdfSource`), keeping its fonts.
- **`print`** uses the browser's own print view.

## Colours

The tools are white. To change that, set any of these in your CSS: `--ink-panel-bg`,
`--ink-panel-fg`, `--ink-panel-title`, `--ink-panel-muted`, `--ink-panel-rule`,
`--ink-panel-hover` and `--ink-swatch-ring` (a `box-shadow` round each colour, so that dark
ink shows on a dark background).

## Several devices at once

Write on an iPad, change slides from a phone, and have the projector and your students' screens
follow along. This needs a small relay server:
[here is how it works](DEVELOPING.md#presenting-from-several-devices).

Working on annotate itself? See [DEVELOPING.md](DEVELOPING.md).
