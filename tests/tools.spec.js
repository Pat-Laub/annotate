const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { openPad, paths, tool, act, openMore, drag, untilSaved, drawStroke, mod } = require('./support/pad');

// These cover the tools that exist only in this fork. ACTL2131's copy of
// annotate.js has pen, highlighter and eraser and nothing else, so every
// assertion here is a feature the unification has to carry across rather than
// quietly drop.

const texts = page => page.locator('svg.ink-pen .ink-text, .ink-layer .ink-text');

test('a text box can be typed and kept', async ({ page }) => {
  await openPad(page);
  await tool(page, 'text').click();

  const box = await page.locator('.ink-surface').boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);

  const editor = page.locator('.ink-text-editor');
  await expect(editor).toBeVisible();
  await editor.type('Hello pad');
  await page.keyboard.press(`${mod}+Enter`);
  await expect(editor).toBeHidden();

  await expect(page.locator('svg.ink-layer.ink-text')).toContainText('Hello pad');

  await untilSaved(page, 1);
  await page.reload();
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await expect(page.locator('svg.ink-layer.ink-text')).toContainText('Hello pad');
});

test('a text box can be edited, and emptying it takes it away', async ({ page }) => {
  await openPad(page);
  const box = await page.locator('.ink-surface').boundingBox();
  const text = page.locator('svg.ink-layer.ink-text text');
  const editor = page.locator('.ink-text-editor');
  const edit = async (value, key) => {
    await tool(page, 'text').click();
    await page.mouse.click(box.x + box.width * 0.32, box.y + box.height * 0.37);
    await editor.fill(value);
    await page.keyboard.press(key);
    await expect(editor).toBeHidden();
  };
  await edit('First', `${mod}+Enter`);
  await edit('Second', `${mod}+Enter`);
  await expect(text).toHaveText(['Second']);

  await edit('Third', 'Escape');
  await expect(text, 'Escape kept the edit').toHaveText(['Second']);

  await edit('', `${mod}+Enter`);
  await expect(text).toHaveCount(0);
});

test('the text box shows in full screen', async ({ page }) => {
  await openPad(page);
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.fullscreenElement);
  await tool(page, 'text').click();

  const box = await page.locator('.ink-surface').boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);
  const editor = page.locator('.ink-text-editor');
  await expect(editor).toBeVisible();

  // A box outside the fullscreen element is laid out but never painted.
  const hit = await editor.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit, 'the text box is hidden behind the fullscreen element').toBe(true);
});

test('the lasso selects a stroke and the selection can be moved', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);
  await expect(paths(page)).toHaveCount(1);

  const before = await page.evaluate(() =>
    document.querySelector('svg.ink-pen path').getBBox().x);

  await tool(page, 'select').click();
  // Circle the stroke.
  await drag(page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  await expect(page.locator('.ink-selection-box')).toBeVisible();

  // Drag from inside the selection to move it right.
  await drag(page, [[0.45, 0.47], [0.60, 0.47]]);
  const after = await page.evaluate(() =>
    document.querySelector('svg.ink-pen path').getBBox().x);
  expect(after, 'the selection did not move').toBeGreaterThan(before + 10);
});

test('a selection can be copied and pasted', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);
  await expect(paths(page)).toHaveCount(1);

  await tool(page, 'select').click();
  await drag(page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  await expect(page.locator('.ink-selection-box')).toBeVisible();

  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expect(paths(page)).toHaveCount(2);
});

test('a selection can be carried on to the next slide', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);
  await tool(page, 'select').click();
  await drag(page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  const box = () => paths(page).evaluate(el => { const b = el.getBBox(); return [Math.round(b.x), Math.round(b.y)]; });
  const [x, y] = await box();

  await act(page, 'continue').click();
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h)).toBe(1);
  await expect(page.locator('.ink-selection-box')).toBeVisible();
  const [nextX, nextY] = await box();
  expect(nextX).toBe(x);
  expect(nextY, 'the copy is not at the top of the page').toBeLessThan(y / 2);

  await page.evaluate(() => Reveal.slide(0));
  await expect(paths(page), 'the original went with it').toHaveCount(1);
});

test('a selection can be deleted', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);
  await tool(page, 'select').click();
  await drag(page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  await expect(page.locator('.ink-selection-box')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(paths(page)).toHaveCount(0);
});

test('ruled writing guides can be toggled', async ({ page }) => {
  await openPad(page);
  await openMore(page);

  // annotate.js marks the button `active` and hides the guide layer with
  // `ink-rules-hidden`, so assert on both rather than on either alone.
  const state = () => page.evaluate(() => ({
    active: document.querySelector('.ink-panel [data-act="rules"]').classList.contains('active'),
    hidden: !!document.querySelector('.ink-rules-hidden')
  }));

  const before = await state();
  await act(page, 'rules').click();
  const after = await state();

  expect(after.active, 'the guides button did not change state').not.toBe(before.active);
  expect(after.hidden, 'the guide layer did not follow the button').toBe(!after.active);
});

// The selection layer's own box has to match the ink layers', or everything
// drawn in slide coordinates -- the lasso, the selection box, the handles --
// renders scaled and offset from the pointer that drew it.
test('the lasso is drawn under the pointer that draws it', async ({ page }) => {
  await openPad(page);
  await drawStroke(page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);

  await tool(page, 'select').click();
  await drag(page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  await expect(page.locator('.ink-selection-box')).toBeVisible();

  const { box, stroke } = await page.evaluate(() => ({
    box: document.querySelector('.ink-selection-box').getBoundingClientRect().toJSON(),
    stroke: document.querySelector('svg.ink-pen path').getBoundingClientRect().toJSON()
  }));
  // The box hugs the stroke it encircles, so the two rectangles sit on top of
  // one another on screen.
  expect(Math.abs(box.x - stroke.x), 'the selection box is not over the stroke').toBeLessThan(40);
  expect(Math.abs(box.y - stroke.y), 'the selection box is not over the stroke').toBeLessThan(40);
  expect(box.width / stroke.width).toBeGreaterThan(0.7);
  expect(box.width / stroke.width).toBeLessThan(1.4);
});

// A lecture deck is driven with an Apple Pencil and no keyboard, so the
// deck-wide clear needs a menu entry of its own rather than ⇧-clicking the
// slide one. The page delete goes the other way: it only works where the pages
// plugin is on, so a deck without it should not show the entry at all.
async function openFixedDeck(page) {
  await page.goto('no-pages.html');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await page.locator('.ink-surface').waitFor();
}

test('clear this deck takes the ink off every slide', async ({ page }) => {
  await openFixedDeck(page);
  await drawStroke(page, [[0.3, 0.45], [0.5, 0.5]]);
  await expect(paths(page)).toHaveCount(1);

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h)).toBe(1);
  await drawStroke(page, [[0.3, 0.45], [0.5, 0.5]]);
  await expect(paths(page)).toHaveCount(1);

  page.on('dialog', dialog => dialog.accept());
  await openMore(page);
  await act(page, 'clear-deck').click();
  await expect(paths(page)).toHaveCount(0);

  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h)).toBe(0);
  await expect(paths(page), 'the first slide kept its ink').toHaveCount(0);
});

test('a deck without page growth hides the page delete', async ({ page }) => {
  await openFixedDeck(page);
  await openMore(page);
  await expect(act(page, 'delete-page')).toBeHidden();
  await expect(act(page, 'clear-deck')).toBeVisible();
});

// option() has no icon fallback the way button() does, so a name missing from
// ICONS interpolates `undefined` into the markup and the label reads
// "undefinedDownload annotated PDF".
test('every menu option draws an icon', async ({ page }) => {
  await openPad(page);
  await openMore(page);
  const bad = await page.$$eval('.ink-more .ink-option', options => options
    .filter(o => !o.querySelector('svg path') || o.textContent.includes('undefined'))
    .map(o => o.dataset.act));
  expect(bad, 'these options have no icon').toEqual([]);
});

// A lecture deck sets its own nib and replay delay in _quarto.yml; the fixture
// carries the same two options ACTL2131 does. Both are only defaults: a width
// or delay already stored from a previous session still wins.
test('a deck can set the starting nib width and replay delay', async ({ page }) => {
  await openFixedDeck(page);
  await tool(page, 'pen').click();
  await expect(page.locator('.ink-nib text')).toHaveText('1.7');
  await openMore(page);
  await expect(page.locator('.ink-delay text')).toHaveText('0 ms');
});

// The ink surface is a sibling of `.reveal` and sits above it, so with a tool
// in hand a tap on one of reveal's own arrows lands on the surface and reveal's
// click listener never runs -- the pen just draws over the arrow. `ours()`
// already stands aside for anything in CHROME, but it reads `e.target`, which
// is the surface, so it cannot see what the tip is actually over. Reported from
// a lecture on 16 Sep 2026: the arrows used to be tappable with the Pencil.
test('a tap on reveal\'s arrow reaches it through the ink surface', async ({ page }) => {
  const count = () => page.evaluate(() =>
    document.querySelectorAll('.reveal .slides section').length);
  const at = () => page.evaluate(() => Reveal.getIndices().h);

  await openPad(page);

  // Grow a second page and come back, so the forward arrow has a route and is
  // enabled; on a single-page deck reveal hides it entirely.
  await page.keyboard.press('ArrowRight');
  await expect.poll(count).toBe(2);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(at).toBe(0);

  await tool(page, 'pen').click();
  await expect(page.locator('.navigate-right')).toHaveClass(/enabled/);

  // This deck packs its chrome into a corner: the slide number sits directly
  // over the 12px arrow, and it is chrome too, so it legitimately takes the tap
  // first. ACTL2131 puts the counter at the top right, nowhere near the arrows.
  // Hide it so the point under test is unambiguously the arrow.
  await page.addStyleTag({ content: '.slide-number { display: none !important; }' });

  const box = await page.locator('.navigate-right').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

  await expect.poll(at, { message: 'the arrow did not navigate' }).toBe(1);
  await expect(paths(page)).toHaveCount(0);
});

test('ruled guides are off by default, and come on at the middle of the spacing range', async ({ page }) => {
  await openPad(page);
  await openMore(page);

  const state = () => page.evaluate(() => ({
    active: document.querySelector('.ink-panel [data-act="rules"]').classList.contains('active'),
    hidden: !!document.querySelector('.ink-rules-hidden'),
    label: document.querySelector('.ink-rule-preview').getAttribute('aria-label'),
    closer: document.querySelector('.ink-panel [data-act="rules-closer"]').disabled,
    farther: document.querySelector('.ink-panel [data-act="rules-farther"]').disabled
  }));

  const before = await state();
  expect(before.active, 'the guides started on').toBe(false);
  expect(before.hidden).toBe(true);

  await act(page, 'rules').click();
  const s = await state();
  expect(s.active).toBe(true);
  expect(s.hidden).toBe(false);
  expect(s.label).toBe('Rule spacing: 31 slide units');
  expect(s.closer, 'the default sits at the closest spacing').toBe(false);
  expect(s.farther, 'the default sits at the widest spacing').toBe(false);
});

// The guides are a writing aid for the person holding the pen. An audience
// window is only watching, so it gets a clean page unless it asks for them.
test('a projected viewer starts without the ruled guides', async ({ page }) => {
  await page.goto('index.html?project');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  const guide = page.locator('.ink-guide');
  await expect(guide).toHaveClass(/ink-rules-hidden/);

  // The shortcut still works there, for anyone who does want them.
  await page.keyboard.press('r');
  await expect(guide).not.toHaveClass(/ink-rules-hidden/);
});

// The mark for "this tool is in hand" is a ring in the colour that tool would
// lay down, so the rail answers what the next stroke will look like. A filled
// block cannot: it would be $ink-accent, which is the Blue swatch exactly.
test('the tool in hand is ringed in the colour it draws', async ({ page }) => {
  await openPad(page);
  const ring = name => page.locator(`.ink-panel [data-tool="${name}"]`)
    .evaluate(el => el.style.getPropertyValue('--ink-ring').trim());

  await page.locator('.ink-panel [data-colour="#d94827"]').click();
  expect(await ring('pen'), 'the pen does not follow the chosen swatch').toBe('#d94827');

  // Black is the one swatch the highlighter overrides: it lays down yellow.
  await page.locator('.ink-panel [data-colour="#252525"]').click();
  expect(await ring('highlighter'), 'the highlighter is not yellow on black').toBe('#facc15');
  expect(await ring('pen'), 'the pen is not black on black').toBe('#252525');

  // Nothing is drawn by these two, so they take the stylesheet's neutral.
  expect(await ring('eraser'), 'the eraser is not its rubber colour').toBe('#f9a8d4');
  expect(await ring('select'), 'the lasso claims a colour it has none of').toBe('');
});

// Blue is the colour a deck starts in; black sits last, under red, and is
// still the swatch the highlighter turns yellow.
test('the swatches start on blue and end on black', async ({ page }) => {
  await openPad(page);
  const swatches = await page.locator('.ink-panel [data-colour]')
    .evaluateAll(els => els.map(el => el.dataset.colour));
  expect(swatches).toEqual(['#2668c7', '#0f9d58', '#e8710a', '#d94827', '#252525']);
  await expect(page.locator('.ink-panel [data-colour="#2668c7"]')).toHaveClass(/active/);

  await page.locator('.ink-panel [data-tool="highlighter"]').click();
  await expect(page.locator('.ink-panel [data-colour="#252525"]')).toHaveAttribute('title', 'Yellow');
});

// The tray names the release in hand, so a reload can be seen to have fetched
// a new one. It is a label, not a control.
test('the more tray ends with the version in _extension.yml', async ({ page }) => {
  const [, version] = fs.readFileSync('_extensions/Pat-Laub/annotate/_extension.yml', 'utf8').match(/^version: (.+)$/m);
  await openPad(page);
  await openMore(page);
  const last = page.locator('.ink-more > :last-child');
  await expect(last).toHaveClass(/ink-version/);
  await expect(last).toHaveText(`Annotate v${version}`);
  expect(await last.evaluate(e => e.tagName)).not.toBe('BUTTON');
});

test('the wheel steps through the colours, and its button swaps pen and highlighter', async ({ page }) => {
  await openPad(page);
  await page.clock.install();
  const inHand = page.locator('.ink-panel .ink-swatch.active');
  const colours = await page.locator('.ink-panel .ink-swatch').evaluateAll(all => all.map(b => b.dataset.colour));
  await expect(inHand).toHaveAttribute('data-colour', colours[0]);

  await page.mouse.move(400, 300);
  // A trackpad sends one push as a burst, which counts as one step.
  await page.locator('.ink-surface').evaluate(surface => {
    for (let i = 0; i < 5; i++) {
      surface.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 }));
    }
  });
  await expect(inHand).toHaveAttribute('data-colour', colours[1]);
  await page.clock.fastForward(300);
  await page.mouse.wheel(0, -100);
  await expect(inHand).toHaveAttribute('data-colour', colours[0]);

  await page.mouse.click(400, 300, { button: 'middle' });
  await expect(tool(page, 'highlighter')).toHaveClass(/active/);
  await expect(page.locator('.ink-layer path')).toHaveCount(0);
});
