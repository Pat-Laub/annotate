const { test, expect } = require('@playwright/test');

// multiplex.js has two views -- a presenter drives, a student follows -- and
// two transports: the relay, and the BroadcastChannel that reaches this
// browser's other windows. The rule is meant to be the same on both, so a
// window being watched never moves the ones beside it.
//
// A second BroadcastChannel object in the same document hears everything the
// deck's own object sends, which is enough to see what a window puts out
// without opening a second window to receive it.
//
// The channel is only opened inside the revealjs-presenter app, whose bridge
// sets __mpxBridgeInstalled; these tests pretend to be in it.
const inApp = page => page.addInitScript(() => { window.__mpxBridgeInstalled = true; });

const listen = page => page.evaluate(() => {
  window.channelMessages = [];
  const channel = new BroadcastChannel('reveal-multiplex');
  channel.onmessage = event => {
    if (event.data && !event.data.sync) window.channelMessages.push(event.data);
  };
});

async function open(page, handed) {
  await inApp(page);
  if (handed) await page.addInitScript(given => { window.__multiplex = given; }, handed);
  await page.goto('no-pages.html');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await listen(page);
}

// Anything the deck posted has arrived by the time a message posted after it
// has, so the negative assertions below need no sleep.
async function settle(page) {
  await page.evaluate(() =>
    new BroadcastChannel('reveal-multiplex').postMessage({ marker: true }));
  await page.waitForFunction(() => window.channelMessages.some(m => m.marker));
  return page.evaluate(() => window.channelMessages.filter(m => !m.marker));
}

async function nextSlide(page) {
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h),
    { message: 'the deck did not move' }).toBe(1);
}

test('a plain deck drives the windows beside it', async ({ page }) => {
  await open(page);
  await nextSlide(page);

  const sent = await settle(page);
  expect(sent.length, 'the slide change went nowhere').toBeGreaterThan(0);
  expect(sent[sent.length - 1].state.indexh).toBe(1);
});

// Two browser tabs of one deck are for looking at two slides, not for
// presenting: the channel is the app's transport only.
test('a plain browser tab does not drive the tabs beside it', async ({ page }) => {
  await page.goto('no-pages.html');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await listen(page);
  await nextSlide(page);

  expect(await settle(page), 'the tab drove the channel').toEqual([]);
});

// An audience once followed the relay but still drove the channel: a drag of
// its own slider, or a stray click, went out to every other window of the browser.
test('a relay audience does not drive the windows beside it', async ({ page }) => {
  await open(page, { role: 'audience', token: 'test-token' });
  await nextSlide(page);

  expect(await settle(page), 'the audience view drove the channel').toEqual([]);
});

test('a presenter drives the windows beside it', async ({ page }) => {
  await open(page, { role: 'presenter', token: 'test-token' });
  await nextSlide(page);

  const sent = await settle(page);
  expect(sent.length, 'the slide change went nowhere').toBeGreaterThan(0);
});

// `?project` typed on a deck this device has no credentials for is that same
// follower with nothing to sign in to: a second window of this browser put on a
// projector, where the channel carries everything already.
test('a projected window with no credentials follows the channel without answering it', async ({ page }) => {
  await inApp(page);
  await page.goto('no-pages.html?project');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());

  await page.evaluate(() => new BroadcastChannel('reveal-multiplex').postMessage({
    state: { indexh: 1, indexv: 0 }, path: location.pathname, at: Date.now()
  }));
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h),
    { message: 'the projected window did not follow' }).toBe(1);

  await listen(page);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => Reveal.getIndices().h)).toBe(0);
  expect(await settle(page), 'the projected window answered back').toEqual([]);
});

/* ------------------------ which mode this window is in ------------------ */
// The two views are the same deck with the same chrome. Each window says which
// it is as it opens, and then gets out of the way.

async function openProjected(page) {
  await inApp(page);
  await page.goto('no-pages.html?project');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
}

const mode = page => page.locator('.multiplex-mode');

test('a projected window says it is following', async ({ page }) => {
  await page.clock.install();
  await openProjected(page);

  await expect(mode(page)).toContainText(/following/i);
  await page.clock.fastForward(4000);
  await expect(mode(page), 'the caption stayed on the projector').toBeHidden({ timeout: 2000 });
});

test('a presenting window says it is presenting', async ({ page }) => {
  await open(page, { role: 'presenter', token: 'test-token' });

  await expect(mode(page)).toContainText(/presenting/i);
});

test('an ordinary deck says nothing about modes', async ({ page }) => {
  await open(page);

  await expect(mode(page)).toHaveCount(0);
});

/* ---------------------- browsing away from the presenter ---------------- */
// A window that is only watching still has a reason to look back a slide, and
// being dragged forward again by the next message is worse than not moving at
// all. One moved by hand stops following, says so, and keeps the way back one
// tap away.

const chip = page => page.locator('.multiplex-detached');

// Post as some other window would. Waits for the deck to have taken it, so a
// following assertion is not racing the message.
const tell = (page, indexh) => page.evaluate(h => new BroadcastChannel('reveal-multiplex')
  .postMessage({ state: { indexh: h, indexv: 0 }, path: location.pathname, at: Date.now() }), indexh);

const at = page => page.evaluate(() => Reveal.getIndices().h);

test('a projected window moved by hand stops following', async ({ page }) => {
  await openProjected(page);
  await listen(page);
  await tell(page, 1);
  await expect.poll(() => at(page), { message: 'the window did not follow' }).toBe(1);

  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => at(page)).toBe(0);
  await expect(chip(page)).toBeVisible();

  await tell(page, 1);
  await settle(page);
  expect(await at(page), 'the presenter dragged the window forward again').toBe(0);
});

test('Return live puts the window back on the presenter\'s slide', async ({ page }) => {
  await openProjected(page);
  await listen(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => at(page)).toBe(1);
  await expect(chip(page)).toBeVisible();

  await tell(page, 0);
  await settle(page);
  expect(await at(page), 'it followed while detached').toBe(1);

  await chip(page).getByRole('button').click();

  await expect.poll(() => at(page), { message: 'it did not catch up' }).toBe(0);
  await expect(chip(page)).toBeHidden();

  await tell(page, 1);
  await expect.poll(() => at(page), { message: 'it did not resume following' }).toBe(1);
});

test('the chip is set at half the size of the slide text', async ({ page }) => {
  await openProjected(page);
  await page.keyboard.press('ArrowRight');
  await expect(chip(page)).toBeVisible();

  const sizes = await page.evaluate(() => {
    const p = Reveal.getCurrentSlide().querySelector('p');
    const shown = p.getBoundingClientRect().width / p.offsetWidth;
    return {
      chip: parseFloat(getComputedStyle(document.querySelector('.multiplex-detached')).fontSize),
      text: parseFloat(getComputedStyle(p).fontSize) * shown
    };
  });
  expect(sizes.chip).toBeGreaterThan(sizes.text * 0.45);
  expect(sizes.chip).toBeLessThan(sizes.text * 0.55);
});

test('the mode caption matches the chip, at the bottom', async ({ page }) => {
  await openProjected(page);
  const caption = await mode(page).evaluate(el => {
    const s = getComputedStyle(el);
    return { size: s.fontSize, bottom: s.bottom };
  });
  await page.keyboard.press('ArrowRight');
  const pill = await chip(page).evaluate(el => {
    const s = getComputedStyle(el);
    return { size: s.fontSize, bottom: s.bottom };
  });
  expect(caption).toEqual(pill);
});

// A projected screen is not to carry a permanent caption, however small.
test('the chip fades once the window is left alone, and the pointer brings it back', async ({ page }) => {
  await page.clock.install();
  await openProjected(page);
  await page.keyboard.press('ArrowRight');
  await expect(chip(page)).toBeVisible();

  await page.clock.fastForward(5000);
  await expect(chip(page), 'the chip stayed on the projector').toBeHidden({ timeout: 2000 });

  await page.mouse.move(100, 100);
  await expect(chip(page)).toBeVisible();
});

test('a slide change brings the faded chip back', async ({ page }) => {
  await page.clock.install();
  await openProjected(page);
  await page.keyboard.press('ArrowRight');
  await expect(chip(page)).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(chip(page)).toBeHidden({ timeout: 2000 });

  await page.keyboard.press('ArrowLeft');
  await expect(chip(page)).toBeVisible();
});

// The plugin comes after the deck in the page, and a browser can stop to start
// the deck before it reads that far.
test('the chip shows on a deck that was ready before the plugin', async ({ page }) => {
  await page.route('**/no-pages.html?project', async route => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/<script>\s*Reveal\.registerPlugin\(/, '<script src="late.js"></script>$&');
    await route.fulfill({ response, body });
  });
  await page.route('**/late.js', async route => {
    await page.waitForFunction(() => document.querySelector('.reveal.ready'), null, { polling: 50 });
    await route.fulfill({ contentType: 'text/javascript', body: '' });
  });
  await openProjected(page);
  await page.keyboard.press('ArrowRight');
  await expect(chip(page)).toBeVisible();
});

test('the chip still shows in full screen', async ({ page }) => {
  await openProjected(page);
  await page.keyboard.press('f');
  await page.waitForFunction(() => document.fullscreenElement);
  await page.keyboard.press('ArrowRight');
  await expect(chip(page)).toBeVisible();

  // A box outside the fullscreen element is laid out but never painted.
  const hit = await page.evaluate(() => {
    const c = document.querySelector('.multiplex-detached'), r = c.getBoundingClientRect();
    return c.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit, 'the chip is hidden behind the fullscreen element').toBe(true);
});

test('a window that is following says nothing', async ({ page }) => {
  await openProjected(page);
  await tell(page, 1);
  await expect.poll(() => at(page)).toBe(1);

  await expect(chip(page)).toHaveCount(0);
});

test('a projected window shows the progress bar', async ({ page }) => {
  await page.goto('no-pages.html?project');
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await expect(page.locator('.reveal .progress')).toBeVisible();
});

test('the latency readout shows only when the address asks for it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('multiplex-debug', '1');
    window.__multiplex = { role: 'presenter', token: 'test-token', server: 'http://127.0.0.1:9' };
  });
  for (const [query, count] of [['', 0], ['?latency', 1]]) {
    await page.goto('no-pages.html' + query);
    await page.waitForFunction(() => window.Reveal && Reveal.isReady());
    await expect(page.locator('.multiplex-mode')).toHaveCount(1);
    await expect(page.locator('.multiplex-latency')).toHaveCount(count);
  }
});

/* ------------------------------- the relay ------------------------------- */
// Between devices everything goes through a socket.io relay. The page plays the
// relay's part: `relay.emitted` is what the deck sent it, and `relay.deliver`
// hands the deck a message from it.
async function openRelayed(page, role, query = '') {
  await page.addInitScript(role => {
    const heard = {};
    window.relay = {
      emitted: [],
      deliver: (name, message) => (heard[name] || []).forEach(f => f(message))
    };
    const io = { connect: () => ({
      on: (name, f) => { (heard[name] = heard[name] || []).push(f); },
      emit: (name, message) => { window.relay.emitted.push([name, message]); }
    }) };
    Object.defineProperty(window, 'io', { get: () => io, set() {} });
    window.__multiplex = { role, token: 'test-token', server: 'https://relay.test' };
  }, role);
  await page.goto('no-pages.html' + query);
  await page.waitForFunction(() => window.Reveal && Reveal.isReady());
}

const deliver = (page, name, message) =>
  page.evaluate(([name, message]) => window.relay.deliver(name, message), [name, message]);
const emitted = (page, name) => page.evaluate(name =>
  window.relay.emitted.filter(e => e[0] === name).map(e => e[1]), name);

test('a presenter tells the relay its slide, and tells whoever asks', async ({ page }) => {
  await openRelayed(page, 'presenter');
  await nextSlide(page);
  expect((await emitted(page, 'state')).pop().state.indexh).toBe(1);

  await page.evaluate(() => { window.relay.emitted.length = 0; });
  await deliver(page, 'sync');
  const answer = await emitted(page, 'state');
  expect(answer.length, 'the question went unanswered').toBeGreaterThan(0);
  expect(answer.pop().state.indexh).toBe(1);
});

test('an audience asks the relay, follows it, and tells it nothing', async ({ page }) => {
  await openRelayed(page, 'audience');
  await deliver(page, 'connect');
  expect(await emitted(page, 'sync'), 'it did not ask where the presenter is').toHaveLength(1);

  const path = await page.evaluate(() => location.pathname);
  await deliver(page, 'state', { state: { indexh: 1, indexv: 0 }, path: '/another-deck.html', at: Date.now() });
  expect(await at(page), 'it followed another deck').toBe(0);
  await deliver(page, 'state', { state: { indexh: 1, indexv: 0 }, path, at: Date.now() });
  expect(await at(page), 'it did not follow').toBe(1);

  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => at(page)).toBe(0);
  expect(await emitted(page, 'state')).toEqual([]);
});

test('a refused sign-in says so', async ({ page }) => {
  await openRelayed(page, 'presenter');
  await deliver(page, 'error', 'unauthorized');
  await expect(page.locator('.multiplex-notice')).toHaveText('Multiplex sign-in expired');
});

test('latency is timed there and back through another presenter', async ({ page }) => {
  await page.clock.install();
  await openRelayed(page, 'presenter', '?latency');
  await page.clock.fastForward(1000);
  const [ping] = await emitted(page, 'state');
  await deliver(page, 'state', { probe: ping.probe, echo: true });
  await expect(page.locator('.multiplex-latency')).toHaveText(/^one-way ~\d+ms/);

  await deliver(page, 'state', { probe: 5 });
  expect((await emitted(page, 'state')).pop()).toEqual({ probe: 5, echo: true });
});
