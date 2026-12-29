const { test, expect } = require('@playwright/test');
const { openPad, paths, tool } = require('./support/pad');

// lecture-slides zooms the stage, on this screen only: Z, or a pinch. The rail
// is what you write with, so it stays where it is.
test.use({ hasTouch: true, viewport: { width: 1248, height: 936 } });

const box = (page, selector) => page.locator(selector).boundingBox();
const zoomed = page => page.evaluate(() => document.documentElement.classList.contains('zoomed'));

async function zoomIn(page, x, y) {
  await page.mouse.move(x, y);
  await page.keyboard.press('z');
  await expect.poll(async () => (await box(page, '.deck-stage')).width).toBeCloseTo(2 * 1248, 0);
}

test('the rail stays put and still works while the slide is zoomed', async ({ page }) => {
  await openPad(page);
  const before = await box(page, '.ink-panel');
  await zoomIn(page, 300, 400);
  expect(await box(page, '.ink-panel')).toEqual(before);

  await tool(page, 'highlighter').click();
  await expect(tool(page, 'highlighter')).toHaveClass(/active/);
  const grip = await box(page, '.ink-grip');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(60, 500, { steps: 10 });
  await page.mouse.up();
  const after = await box(page, '.ink-panel');
  expect(after.x, 'the rail did not go where it was dragged').toBeLessThan(80);
  expect(after.width).toBeCloseTo(before.width, 0);
});

test('ink drawn while zoomed is under the pen', async ({ page }) => {
  await openPad(page);
  await tool(page, 'pen').click();
  await zoomIn(page, 300, 400);
  await page.mouse.move(500, 400);
  await page.mouse.down();
  await page.mouse.move(800, 600, { steps: 10 });
  await page.mouse.up();
  const ink = await box(page, 'svg.ink-pen path');
  expect(Math.abs(ink.x - 500)).toBeLessThan(6);
  expect(Math.abs(ink.y - 400)).toBeLessThan(6);
  expect(Math.abs(ink.x + ink.width - 800)).toBeLessThan(6);
});

test('the rail stays out of the overview', async ({ page }) => {
  await openPad(page);
  await page.evaluate(() => Reveal.toggleOverview(true));
  await expect(page.locator('.ink-panel')).toBeHidden();
});

test.describe('with two fingers', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'needs real touches');

  async function pinchOut(page) {
    const client = await page.context().newCDPSession(page);
    const touch = (type, xs) => client.send('Input.dispatchTouchEvent',
      { type, touchPoints: xs.map((x, id) => ({ x, y: 450, id })) });
    await touch('touchStart', [500, 600]);
    for (let i = 1; i <= 10; i++) await touch('touchMove', [500 - 10 * i, 600 + 10 * i]);
    await touch('touchEnd', []);
  }

  // As on an iPad, where fingers never draw.
  const seePen = page => page.evaluate(() => {
    for (const type of ['pointerdown', 'pointerup']) {
      document.querySelector('.ink-surface').dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 77, clientX: 300, clientY: 300, pressure: 0.4
      }));
    }
  });

  test('a pinch with the pen out zooms, and draws nothing', async ({ page }) => {
    await openPad(page);
    await tool(page, 'pen').click();
    await seePen(page);
    const n = await paths(page).count();
    await pinchOut(page);
    expect(await zoomed(page)).toBe(true);
    await expect(paths(page)).toHaveCount(n);
  });

  test('where a finger draws, two of them do not zoom', async ({ page }) => {
    await openPad(page);
    await tool(page, 'pen').click();
    await pinchOut(page);
    expect(await zoomed(page)).toBe(false);
    await expect(paths(page)).toHaveCount(1);
  });
});
