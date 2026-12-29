const { test, expect } = require('@playwright/test');
const { openPad, openMore, tool, act, sweep, drawStroke } = require('./support/pad');

// The export is the file a lecturer keeps and mails around, so it must hold the
// ink and little else: an hour of pointer events must not ride along with it.
test('an export carries the ink, not a trace of every pointer event', async ({ page }) => {
  await openPad(page);
  await tool(page, 'pen').click();
  for (let i = 0; i < 4; i++) {
    await sweep(page, [[0.2, 0.3 + i * 0.1], [0.5, 0.35 + i * 0.1], [0.8, 0.3 + i * 0.1]], 60);
  }
  await openMore(page);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    act(page, 'download').click()
  ]);
  const body = require('fs').readFileSync(await download.path(), 'utf8');
  const payload = JSON.parse(body);

  expect(Object.keys(payload)).not.toContain('diagnostics');
  const ink = JSON.stringify(payload.ink).length;
  expect(body.length, `export is ${body.length} bytes for ${ink} bytes of ink`)
    .toBeLessThan(ink * 2 + 2000);
});

// An export is now what happened, not what survived: a stroke that was rubbed
// out is in the file, with what took it and whether that was undone. Without
// it the one thing a misfiring gesture leaves behind is the absence of ink.
test('an export carries what was erased, and what took it', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.44, 0.34], [0.45, 0.48], [0.46, 0.62]]);
  const scribble = [];
  for (let i = 0; i <= 14; i++) scribble.push([i % 2 ? 0.56 : 0.34, 0.38 + i * 0.012]);
  await sweep(page, scribble, 8);
  await openMore(page);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    act(page, 'download').click()
  ]);
  const payload = JSON.parse(require('fs').readFileSync(await download.path(), 'utf8'));

  const gone = Object.values(payload.erased || {}).flat();
  expect(gone.length, 'the erased strokes are not in the export').toBeGreaterThan(0);
  expect(gone.every(s => typeof s.b === 'string'), 'erased ink is not packed like the rest').toBe(true);
  expect(gone.some(s => s.x.r === 'target'), 'what the scribble took is missing').toBe(true);
  expect(gone.some(s => s.x.r === 'gesture'), 'the scribble itself is missing').toBe(true);
  // Thresholds move; a log read next month has to say what judged it.
  expect(payload.scribble.crossings, 'the thresholds in force are not recorded').toBeDefined();
});

const exportPdf = async page => {
  await openMore(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    act(page, 'pdf').click()
  ]);
  return require('fs').readFileSync(await download.path(), 'latin1');
};
// The pen's starting blue, as the encoder writes a fill colour.
const BLUE_INK = '0.149 0.4078 0.7804 rg';

// Nothing is published beside the fixture, so the overlay has nothing to write
// on and the pages are drawn instead -- with what was written on them.
test('an overlay export with no published PDF still carries the ink', async ({ page }) => {
  await openPad(page);
  await page.evaluate(() => {
    Reveal.configure({ annotate: Object.assign({}, Reveal.getConfig().annotate, { pdf: 'overlay' }) });
  });
  await drawStroke(page);

  expect(await exportPdf(page), 'the PDF has no ink in it').toContain(BLUE_INK);
});

test('an overlay export writes the ink onto the published PDF', async ({ page }) => {
  await openPad(page);
  const published = await page.evaluate(() => {
    Reveal.configure({ annotate: Object.assign({}, Reveal.getConfig().annotate, { pdf: 'overlay' }) });
    return String.fromCharCode(...AnnotationPdf.create({ width: 1244, height: 700, rules: [], pages: [{ strokes: [] }] }));
  });
  await page.route('**/index.pdf', route => route.fulfill({ body: Buffer.from(published, 'latin1') }));
  await drawStroke(page);

  const pdf = await exportPdf(page);
  expect(pdf.startsWith(published), 'the published pages were not kept').toBe(true);
  expect(pdf.slice(published.length), 'the PDF has no ink in it').toContain(BLUE_INK);
});

// Pandoc gives a slide made with `---` no id, so its ink is kept by position.
test('an export carries the ink on a slide without an id', async ({ page }) => {
  await page.goto('no-pages.html');
  await page.locator('.ink-surface').waitFor();
  await page.evaluate(() => {
    Reveal.slide(1);
    Reveal.getCurrentSlide().removeAttribute('id');
  });
  await drawStroke(page);

  expect(await exportPdf(page), 'the PDF has no ink in it').toContain(BLUE_INK);
});

// A deck set to `print` exports reveal's own print view of itself rather than
// a file published beforehand. The dialog is the browser's, so the tests stand
// in for it and note what the print view held when it was asked to print.
const stubPrint = page => page.addInitScript(() => {
  window.print = () => {
    window.top.printed = (window.top.printed || []).concat({
      pages: document.querySelectorAll('.pdf-page').length,
      inked: document.querySelectorAll('.pdf-page .ink-print.ink-pen path').length,
      ruled: document.querySelectorAll('.pdf-page .ink-print-rules').length
    });
  };
});
const usePrint = page => page.evaluate(() => {
  Reveal.configure({ annotate: Object.assign({}, Reveal.getConfig().annotate, { pdf: 'print' }) });
});
const receive = (page, content, local) => page.evaluate(([c, l]) => {
  const e = new CustomEvent('received');
  e.content = c;
  e.local = l;
  document.dispatchEvent(e);
}, [content, local]);
const printed = page => page.evaluate(() => window.printed || []);

test('a print export prints the deck with its ink on it', async ({ page }) => {
  await stubPrint(page);
  await openPad(page);
  await usePrint(page);
  await drawStroke(page);
  await openMore(page);
  await act(page, 'pdf').click();

  await expect.poll(() => printed(page), { message: 'nothing was printed' }).toHaveLength(1);
  const [view] = await printed(page);
  expect(view.pages, 'the print view had no pages').toBeGreaterThan(0);
  expect(view.inked, 'the print view had no ink').toBeGreaterThan(0);
  expect(view.ruled, 'the writing guides were printed').toBe(0);
  await expect(page.locator('iframe.ink-export'), 'the print view was left behind').toHaveCount(0);
});

// Reveal lays the print view out from the pages it finds when it loads, so the
// grown ones have to be back by then.
test('a print export prints every page of a grown pad', async ({ page }) => {
  await stubPrint(page);
  await openPad(page);
  await usePrint(page);
  await drawStroke(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h)).toBe(1);
  await drawStroke(page);
  await openMore(page);
  await act(page, 'pdf').click();

  await expect.poll(() => printed(page), { message: 'nothing was printed' }).toHaveLength(1);
  const [view] = await printed(page);
  expect(view.pages, 'a page is missing from the print').toBe(2);
  expect(view.inked, 'a page was printed without its ink').toBe(2);
});

// The id has to be missing from the print view's own copy of the deck too.
test('a print export carries the ink on a slide without an id', async ({ page }) => {
  await stubPrint(page);
  await page.route('**/no-pages.html*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('id="fixed-two"', '') });
  });
  await page.goto('no-pages.html');
  await page.locator('.ink-surface').waitFor();
  await usePrint(page);
  await page.evaluate(() => Reveal.slide(1));
  expect(await page.evaluate(() => Reveal.getCurrentSlide().id)).toBe('');
  await drawStroke(page);
  await openMore(page);
  await act(page, 'pdf').click();

  await expect.poll(() => printed(page), { message: 'nothing was printed' }).toHaveLength(1);
  const [view] = await printed(page);
  expect(view.pages).toBe(2);
  expect(view.inked, 'the print view had no ink').toBe(1);
});

// A viewer keeps no ink in storage, so the print view has to be handed it.
test('a viewer prints the ink it was sent', async ({ page }) => {
  await stubPrint(page);
  await openPad(page);
  await drawStroke(page);
  const saved = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('reveal-ink-v8:' + location.pathname)));
  await expect.poll(saved, { message: 'the stroke was not saved' }).toBeTruthy();
  const stored = await saved();

  await page.goto('index.html?project');
  await page.locator('.ink-panel').waitFor({ state: 'attached' });
  await page.evaluate(() => localStorage.clear());
  await usePrint(page);
  await receive(page, { a: 'all', ink: stored }, false);

  await openMore(page);
  await act(page, 'pdf').click();
  await expect.poll(() => printed(page), { message: 'nothing was printed' }).toHaveLength(1);
  expect((await printed(page))[0].inked, 'the print view had no ink').toBeGreaterThan(0);
});

// Whichever screen is asked makes the export: nothing is handed across.
test('a presenter prints its own export', async ({ page }) => {
  await stubPrint(page);
  await page.addInitScript(() => { window.__multiplex = { role: 'presenter', token: 'test-token' }; });
  await openPad(page);
  await usePrint(page);
  await page.evaluate(() => {
    window.sent = [];
    document.addEventListener('send', e => window.sent.push(e.content));
  });
  await openMore(page);
  await act(page, 'pdf').click();

  await expect.poll(() => printed(page), { message: 'nothing was printed' }).toHaveLength(1);
  expect(await page.evaluate(() => window.sent.filter(m => m.a === 'export'))).toHaveLength(0);
});

// The deck can look at an export before it is made, and call it off.
test('an export can be called off by the deck', async ({ page }) => {
  await stubPrint(page);
  await openPad(page);
  await usePrint(page);
  await page.evaluate(() => {
    document.addEventListener('annotate-export', e => {
      window.asked = e.detail.mode;
      e.preventDefault();
    });
  });
  await openMore(page);
  await act(page, 'pdf').click();

  expect(await page.evaluate(() => window.asked)).toBe('print');
  await expect(page.locator('iframe.ink-export')).toHaveCount(0);
  expect(await printed(page)).toHaveLength(0);
});

// An iPad prints to A4 whatever the page asks for, so there a `print` deck
// overlays the published PDF instead.
test.describe('on an iPad', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' });

  test('a print deck overlays the published PDF', async ({ page }) => {
    await stubPrint(page);
    await page.addInitScript(() => { window.orientation = 0; });
    await openPad(page);
    await usePrint(page);
    await page.evaluate(() => {
      document.addEventListener('annotate-export', e => { window.asked = e.detail.mode; });
    });
    await openMore(page);
    const asked = page.waitForRequest(/\/index\.pdf/);
    await act(page, 'pdf').click();

    await asked;
    expect(await page.evaluate(() => window.asked)).toBe('overlay');
    await expect(page.locator('iframe.ink-export')).toHaveCount(0);
    expect(await printed(page)).toHaveLength(0);
  });
});
