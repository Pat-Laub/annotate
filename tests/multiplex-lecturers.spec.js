const { test, expect } = require('@playwright/test');
const { paths, tool, act, drag, drawStroke, mod } = require('./support/pad');

// Several devices can present at once: any of them moves the slides and draws,
// and they stay in step. Each device here is its own browser context, with its
// own localStorage, joined up the way the revealjs-presenter app joins its two
// web views. `cut` takes a device off the air, as a lecture theatre's Wi-Fi does,
// and `delayed` holds back what it sends.

// The app's bridge turns each message into a dictionary and back, which keeps
// its fields in no particular order.
const shuffled = (name, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).reverse()) : value;

let devices;
test.beforeEach(() => { devices = []; });
test.afterEach(() => Promise.all(devices.map(d => d.context.close())));

async function join(browser, query = '', { ink } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const device = { context, cut: false };
  device.send = data => Promise.all(devices
    .filter(d => d !== device && !d.cut && !device.cut && d.page)
    .map(d => d.page.evaluate(m => window.bridgeIn && window.bridgeIn(m), JSON.parse(JSON.stringify(data, shuffled)))));
  await context.exposeFunction('bridgeOut', data =>
    device.delayed ? device.delayed.push(data) : device.send(data));
  await context.addInitScript(ink => {
    if (ink && !localStorage.getItem('seeded')) {
      localStorage.setItem('seeded', '1');
      localStorage.setItem('reveal-ink-v8:' + location.pathname, ink);
    }
    window.__mpxBridgeInstalled = true;
    window.BroadcastChannel = function () {
      const channel = this;
      window.bridgeIn = data => channel.onmessage && channel.onmessage({ data });
      this.postMessage = data => { window.bridgeOut(JSON.parse(JSON.stringify(data))); };
    };
  }, ink && JSON.stringify(ink));
  devices.push(device);
  device.page = await context.newPage();
  await device.page.goto('no-pages.html' + query);
  await device.page.waitForFunction(() => window.Reveal && Reveal.isReady());
  await device.page.locator('.ink-surface').waitFor();
  return device;
}

async function reconnect(device) {
  device.cut = false;
  await device.page.evaluate(() => document.dispatchEvent(new CustomEvent('rejoin')));
}

const at = device => device.page.evaluate(() => Reveal.getIndices().h);
const go = (device, h) => device.page.evaluate(h => Reveal.slide(h), h);
const onSlide = (device, h, message) => expect.poll(() => at(device), { message }).toBe(h);
const strokes = (device, n, message) => expect(paths(device.page), message).toHaveCount(n);
const HIGH = [[0.25, 0.30], [0.40, 0.34], [0.55, 0.30]];
const MIDDLE = [[0.25, 0.50], [0.40, 0.54], [0.55, 0.50]];
const LOW = [[0.25, 0.70], [0.40, 0.74], [0.55, 0.70]];

test('every presenting device moves the others, and none is told it has stopped following', async ({ browser }) => {
  const ipad = await join(browser), phone = await join(browser), mac = await join(browser);

  await go(phone, 1);
  await onSlide(ipad, 1, 'the iPad did not follow the phone');
  await onSlide(mac, 1, 'the Mac did not follow the phone');
  await go(mac, 0);
  await onSlide(ipad, 0, 'the iPad did not follow the Mac');
  await onSlide(phone, 0, 'the phone did not follow the Mac');
  for (const d of [ipad, phone, mac]) await expect(d.page.locator('.multiplex-detached')).toHaveCount(0);
});

test('a device that joins catches up, and moves nobody', async ({ browser }) => {
  const ipad = await join(browser);
  await go(ipad, 1);
  await ipad.page.evaluate(() => {
    window.moves = 0;
    Reveal.on('slidechanged', () => { window.moves += 1; });
  });

  const phone = await join(browser);
  await onSlide(phone, 1, 'the phone did not catch up');
  await phone.page.reload();
  await onSlide(phone, 1, 'the phone did not catch up after a reload');
  expect(await ipad.page.evaluate(() => window.moves), 'joining moved the iPad').toBe(0);
});

test('a device opened on another slide joins the one already open there', async ({ browser }) => {
  const ipad = await join(browser, '#/1');
  const phone = await join(browser);
  await onSlide(phone, 1, 'the phone did not catch up');
  await onSlide(ipad, 1, 'joining moved the iPad');
});

test('a device back from a dropped connection catches up', async ({ browser }) => {
  const ipad = await join(browser), phone = await join(browser);
  phone.cut = true;
  await go(ipad, 1);
  await reconnect(phone);
  await onSlide(phone, 1, 'the phone did not catch up');
  await onSlide(ipad, 1, 'the phone dragged the iPad back');
});

// A deck's own controls (ACTL2131's sliders and shared answers) travel as `send`
// events, and answer 'welcome' with where they stand.
const control = device => device.page.evaluate(() => {
  window.value = 'default';
  const send = () => document.dispatchEvent(Object.assign(new CustomEvent('send'), { content: { control: window.value } }));
  document.addEventListener('welcome', send);
  document.addEventListener('received', e => { if (e.content.control) window.value = e.content.control; });
  window.setControl = v => { window.value = v; send(); };
});
const reads = (device, v, message) => expect.poll(() => device.page.evaluate(() => window.value), { message }).toBe(v);

test('a device that joins takes on the others\' controls, and resets none', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await control(ipad);
  await control(mac);
  await go(ipad, 1);
  await onSlide(mac, 1);
  await mac.page.evaluate(() => window.setControl('moved'));
  await reads(ipad, 'moved');

  mac.cut = true;
  await ipad.page.evaluate(() => window.setControl('moved again'));
  await reconnect(mac);
  await reads(mac, 'moved again', 'the Mac did not catch up');
  await reads(ipad, 'moved again', 'the Mac reset the iPad');

  const phone = await join(browser);
  await control(phone);
  await reconnect(phone);
  await reads(phone, 'moved again', 'the phone did not catch up');
  await reads(ipad, 'moved again', 'the phone reset the iPad');
  await reads(mac, 'moved again', 'the phone reset the Mac');
});

test('ink from every device reaches all of them', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await strokes(mac, 1);
  await drawStroke(mac.page, LOW);
  await strokes(ipad, 2, 'the iPad lost its own ink or never got the Mac\'s');
  await strokes(mac, 2);

  const phone = await join(browser);
  await strokes(phone, 2, 'a device that joined late is missing ink');
  await strokes(ipad, 2, 'joining took ink off the iPad');
  await strokes(mac, 2, 'joining took ink off the Mac');
});

test('ink drawn on both sides of a dropped connection all survives', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await strokes(mac, 1);

  ipad.cut = true;
  await drawStroke(ipad.page, MIDDLE);
  await drawStroke(mac.page, LOW);
  await reconnect(ipad);
  await strokes(ipad, 3, 'the iPad is missing ink');
  await strokes(mac, 3, 'the Mac is missing ink');
});

test('ink rubbed out while a device was away stays rubbed out', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await drawStroke(ipad.page, LOW);
  await strokes(mac, 2);

  mac.cut = true;
  await tool(ipad.page, 'eraser').click();
  await drag(ipad.page, HIGH);
  await strokes(ipad, 1);
  await reconnect(mac);
  await strokes(mac, 1, 'the Mac still shows what was rubbed out');
  await strokes(ipad, 1, 'the Mac put back what was rubbed out');

  await ipad.page.waitForTimeout(600);   // longer than save()'s debounce
  await ipad.page.reload();
  await ipad.page.locator('.ink-surface').waitFor();
  await strokes(ipad, 1);
  await strokes(mac, 1);
});

test('the eraser takes the same stroke everywhere, whatever order the ink arrived in', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  ipad.cut = true;
  await drawStroke(ipad.page, HIGH);
  await drawStroke(mac.page, LOW);
  await reconnect(ipad);
  await strokes(ipad, 2);
  await strokes(mac, 2);

  await tool(ipad.page, 'eraser').click();
  await drag(ipad.page, HIGH);
  await strokes(ipad, 1);
  await strokes(mac, 1);
  const y = d => paths(d.page).first().evaluate(el => Math.round(el.getBBox().y));
  expect(await y(mac), 'the Mac lost the wrong stroke').toBe(await y(ipad));
});

test('undo and redo travel, and reach the last change made anywhere', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await strokes(mac, 1);
  await drawStroke(mac.page, LOW);
  await strokes(ipad, 2);

  await act(ipad.page, 'undo').click();
  await strokes(ipad, 1);
  await strokes(mac, 1);
  const y = d => paths(d.page).first().evaluate(el => Math.round(el.getBBox().y));
  expect(await y(ipad), 'undo took the older stroke').toBe(await y(mac));

  await act(ipad.page, 'redo').click();
  await strokes(ipad, 2);
  await strokes(mac, 2, 'the stroke did not come back');
  const phone = await join(browser);
  await strokes(phone, 2, 'a stroke put back is still counted as rubbed out');
});

test('a moved stroke is moved everywhere, not copied', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, [[0.35, 0.45], [0.45, 0.5], [0.55, 0.45]]);
  await strokes(mac, 1);
  await tool(ipad.page, 'select').click();
  await drag(ipad.page, [[0.28, 0.36], [0.62, 0.36], [0.62, 0.60], [0.28, 0.60], [0.28, 0.36]]);
  await drag(ipad.page, [[0.45, 0.47], [0.60, 0.47]]);

  const x = d => paths(d.page).first().evaluate(el => Math.round(el.getBBox().x));
  await expect.poll(() => x(mac)).toBe(await x(ipad));
  await strokes(mac, 1, 'the stroke is there twice');
  await reconnect(mac);
  await strokes(ipad, 1, 'the stroke came back where it was');
});

// A drag that has not been let go of yet.
async function hold(device, points) {
  const box = await device.page.locator('.ink-surface').boundingBox();
  const [first, ...rest] = points.map(([x, y]) => [box.x + box.width * x, box.y + box.height * y]);
  await device.page.mouse.move(...first);
  await device.page.mouse.down();
  for (const p of rest) await device.page.mouse.move(...p, { steps: 5 });
}
const letGo = device => device.page.mouse.up();
const fading = (device, n, message) => expect(device.page.locator('.ink-layer .ink-fading'), message).toHaveCount(n);
const AROUND_MIDDLE = [[0.2, 0.42], [0.6, 0.42], [0.6, 0.62], [0.2, 0.62], [0.2, 0.42]];

// Where an item is on the screen, to the pixel or so.
const box = (device, item) => device.page.locator(item).first().evaluate(el => {
  const b = el.getBoundingClientRect();
  return [b.x, b.y, b.width, b.height].map(v => Math.round(v / 2));
});
const sameBox = async (one, other, item, message) =>
  expect.poll(() => box(other, item), { message }).toEqual(await box(one, item));

test('ink under the eraser fades everywhere before it goes', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await drawStroke(ipad.page, LOW);
  await strokes(mac, 2);

  await tool(ipad.page, 'eraser').click();
  await hold(ipad, HIGH);
  await fading(ipad, 1);
  await fading(mac, 1, 'the Mac was not told what the eraser is over');
  await strokes(mac, 2);
  await letGo(ipad);
  await strokes(mac, 1);
  await fading(mac, 0);
});

test('ink the eraser was over when the slide changed is not left faded', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, HIGH);
  await strokes(mac, 1);
  await tool(ipad.page, 'eraser').click();
  await hold(ipad, HIGH);
  await fading(mac, 1);

  await go(mac, 1);
  await onSlide(ipad, 1);
  await letGo(ipad);
  await go(mac, 0);
  await onSlide(ipad, 0);
  await strokes(mac, 1);
  await fading(ipad, 0);
  await fading(mac, 0, 'the Mac still shows it as about to go');
});

test('a selection is seen moving and resizing everywhere', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(ipad.page, MIDDLE);
  await strokes(mac, 1);
  const item = 'svg.ink-pen path', before = await box(mac, item);
  await tool(ipad.page, 'select').click();
  await drag(ipad.page, AROUND_MIDDLE);

  await hold(ipad, [[0.40, 0.52], [0.50, 0.70]]);
  await sameBox(ipad, mac, item, 'the Mac did not follow the move');
  expect(await box(mac, item)).not.toEqual(before);
  await letGo(ipad);
  await sameBox(ipad, mac, item, 'the Mac put it down somewhere else');

  const surface = await ipad.page.locator('.ink-surface').boundingBox();
  const frame = await ipad.page.locator('.ink-selection-box').boundingBox();
  const corner = [(frame.x + frame.width - surface.x) / surface.width, (frame.y + frame.height - surface.y) / surface.height];
  const moved = await box(mac, item);
  await hold(ipad, [corner, [corner[0] + 0.1, corner[1] + 0.1]]);
  await sameBox(ipad, mac, item, 'the Mac did not follow the resize');
  expect(await box(mac, item)).not.toEqual(moved);
  await letGo(ipad);
  await sameBox(ipad, mac, item, 'the Mac ended up with another size');
  await strokes(mac, 1);
});

test('a text box is seen moving everywhere', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  const item = '.ink-text-item';
  await tool(ipad.page, 'text').click();
  const surface = await ipad.page.locator('.ink-surface').boundingBox();
  await ipad.page.mouse.click(surface.x + surface.width * 0.3, surface.y + surface.height * 0.35);
  await ipad.page.locator('.ink-text-editor').fill('Hello');
  await ipad.page.keyboard.press(`${mod}+Enter`);
  await expect(mac.page.locator(item)).toHaveCount(1);
  const before = await box(mac, item);

  await hold(ipad, [[0.32, 0.37], [0.42, 0.57]]);
  await sameBox(ipad, mac, item, 'the Mac did not follow the text box');
  expect(await box(mac, item)).not.toEqual(before);
  await letGo(ipad);
  await sameBox(ipad, mac, item);
  await expect(mac.page.locator(item)).toHaveCount(1);
});

test('a device joining while a selection is being moved gets it once', async ({ browser }) => {
  const ipad = await join(browser);
  await drawStroke(ipad.page, MIDDLE);
  await tool(ipad.page, 'select').click();
  await drag(ipad.page, AROUND_MIDDLE);
  await hold(ipad, [[0.40, 0.52], [0.45, 0.60]]);

  const mac = await join(browser);
  const surface = await ipad.page.locator('.ink-surface').boundingBox();
  await ipad.page.mouse.move(surface.x + surface.width * 0.5, surface.y + surface.height * 0.7, { steps: 5 });
  await letGo(ipad);
  await strokes(mac, 1, 'the Mac kept a copy from partway through the move');
  await strokes(ipad, 1);
  await sameBox(ipad, mac, 'svg.ink-pen path');
});

test('a device joining halfway through a stroke gets the whole of it', async ({ browser }) => {
  const ipad = await join(browser);
  await tool(ipad.page, 'pen').click();
  const box = await ipad.page.locator('.ink-surface').boundingBox();
  const point = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  await ipad.page.mouse.move(...point(0.25, 0.3));
  await ipad.page.mouse.down();
  await ipad.page.mouse.move(...point(0.4, 0.4), { steps: 5 });

  const mac = await join(browser);
  await ipad.page.mouse.move(...point(0.6, 0.3), { steps: 5 });
  await ipad.page.mouse.up();
  await strokes(ipad, 1);
  await strokes(mac, 1);
  expect(await paths(mac.page).first().getAttribute('d'), 'the stroke stops partway')
    .toBe(await paths(ipad.page).first().getAttribute('d'));
});

test('ink arriving in the middle of a stroke does not cut it short', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  await drawStroke(mac.page, LOW);
  await strokes(ipad, 1);
  // Firefox sends one window's mouse to another that has captured the pointer,
  // so the Mac is finished with it before the iPad's pen goes down.
  mac.delayed = [];
  await tool(mac.page, 'eraser').click();
  await drag(mac.page, LOW);
  await strokes(mac, 0);

  await tool(ipad.page, 'pen').click();
  const box = await ipad.page.locator('.ink-surface').boundingBox();
  const point = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  await ipad.page.mouse.move(...point(0.25, 0.3));
  await ipad.page.mouse.down();
  await ipad.page.mouse.move(...point(0.4, 0.4), { steps: 5 });
  for (const data of mac.delayed) await mac.send(data);
  mac.delayed = null;
  await ipad.page.mouse.move(...point(0.6, 0.3), { steps: 5 });
  await ipad.page.mouse.up();

  await strokes(ipad, 1, 'the Mac\'s eraser did not arrive');
  await strokes(mac, 1);
  const d = await paths(ipad.page).first().getAttribute('d');
  await expect(paths(mac.page).first()).toHaveAttribute('d', d);
  const width = await paths(ipad.page).first().evaluate(el => el.getBoundingClientRect().width);
  expect(width, 'the stroke stops where the message arrived').toBeGreaterThan(box.width * 0.3);
});

test('drawing on a device does not lose the ink it already had saved', async ({ browser }) => {
  const saved = y => ({ 'fixed-one': [
    { t: 'pen', c: '#252525', w: 12, s: true, p: [[900, y, 0.5], [1500, y + 40, 0.5]] }
  ] });
  const ipad = await join(browser, '', { ink: saved(500) });
  const mac = await join(browser, '', { ink: saved(900) });
  await strokes(ipad, 2);
  await strokes(mac, 2);
  await drawStroke(ipad.page, [[0.25, 0.8], [0.40, 0.84], [0.55, 0.8]]);
  await strokes(mac, 3);
  await ipad.page.waitForTimeout(600);
  await mac.context.close();
  devices = [ipad];
  await ipad.page.reload();
  await ipad.page.locator('.ink-surface').waitFor();
  await strokes(ipad, 3);
});

test('the drawing tools and ruled lines stay on the device they were opened on', async ({ browser }) => {
  const ipad = await join(browser), mac = await join(browser);
  const panel = d => d.page.locator('.ink-panel');
  await mac.page.keyboard.press('d');
  await expect(panel(mac)).not.toHaveClass(/active/);
  await expect(panel(ipad)).toHaveClass(/active/);
  await ipad.page.keyboard.press('r');
  await expect(ipad.page.locator('.ink-guide')).not.toHaveClass(/ink-rules-hidden/);
  await expect(mac.page.locator('.ink-guide')).toHaveClass(/ink-rules-hidden/);
});

test('a student sees every presenter\'s slides and ink, and changes nothing', async ({ browser }) => {
  const ipad = await join(browser), phone = await join(browser);
  const student = await join(browser, '?project');
  await drawStroke(ipad.page, HIGH);
  await strokes(student, 1);
  await go(phone, 1);
  await onSlide(student, 1);

  await go(student, 0);
  await expect(student.page.locator('.multiplex-detached')).toBeVisible();
  await student.page.waitForTimeout(300);
  expect(await at(ipad), 'a student moved the lecture').toBe(1);

  await student.page.locator('.multiplex-detached button').click();
  await onSlide(student, 1, 'Return live did not catch up');
});

// lecture-slides' overview travels the way a deck's own controls do.
test('a student who has browsed away stays out of the overview until they return', async ({ browser }) => {
  const ipad = await join(browser), student = await join(browser, '?project');
  await ipad.page.evaluate(() => {
    const send = () => document.dispatchEvent(Object.assign(new CustomEvent('send'), { content: { a: 'overview', on: true } }));
    document.addEventListener('welcome', send);
    window.openOverview = send;
  });
  await student.page.evaluate(() => {
    window.overview = false;
    document.addEventListener('received', e => { if (e.content.a === 'overview') window.overview = e.content.on; });
  });
  const overview = () => student.page.evaluate(() => window.overview);

  await go(student, 1);
  await expect(student.page.locator('.multiplex-detached')).toBeVisible();
  await ipad.page.evaluate(() => window.openOverview());
  await student.page.waitForTimeout(300);
  expect(await overview(), 'the overview opened over what the student was reading').toBe(false);

  await student.page.locator('.multiplex-detached button').click();
  await expect.poll(overview, { message: 'Return live did not catch up' }).toBe(true);
});
