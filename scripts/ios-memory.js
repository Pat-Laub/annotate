#!/usr/bin/env node
// Step through decks in an iPhone simulator, adding up the memory Safari's
// compositing layers take. iOS closes a page at about 1.5 GB, and neither a
// desktop browser nor the simulator itself has any such limit to run into.
//
//   npm run test:ios                 the fixture decks
//   npm run test:ios -- <url> ...    any others the simulator can reach
//
// Needs Xcode and `brew install ios-webkit-debug-proxy`.
const { execFileSync, spawn } = require('child_process');

const LIMIT = 200;   // MB
const PORT = 9321;
const DECKS = ['index.html', 'no-pages.html'].map(deck => 'http://127.0.0.1:4174/docs/' + deck);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' }).trim();

async function until(what, attempt) {
  for (let i = 0; i < 60; i++) {
    const found = await attempt().catch(() => null);
    if (found) return found;
    await wait(500);
  }
  throw new Error('gave up waiting for ' + what);
}

// Safari wraps each page's protocol in messages to a target within it.
async function inspect(address) {
  const socket = new WebSocket(address), answers = {};
  let target, last = 0;
  socket.onmessage = ({ data }) => {
    const { method, params } = JSON.parse(data);
    if (method === 'Target.targetCreated' && params.targetInfo.type === 'page') target = params.targetInfo.targetId;
    if (method !== 'Target.dispatchMessageFromTarget') return;
    const answer = JSON.parse(params.message);
    if (answers[answer.id]) answers[answer.id](answer.result);
  };
  await until('the inspector', async () => target);
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++last;
    answers[id] = resolve;
    setTimeout(() => reject(new Error('Safari closed the page')), 10_000).unref();
    const message = JSON.stringify({ id, method, params });
    socket.send(JSON.stringify({ id, method: 'Target.sendMessageToTarget', params: { targetId: target, message } }));
  });
  const run = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  return { send, run, close: () => socket.close() };
}

async function measure(device, url) {
  simctl('openurl', device, url);
  const page = await until(url, async () => (await (await fetch(`http://127.0.0.1:${PORT + 1}/json`)).json()).find(p => p.url.startsWith(url)));
  const { send, run, close } = await inspect(page.webSocketDebuggerUrl);
  await until('the deck', () => run('!!(window.Reveal && Reveal.isReady())'));
  await send('LayerTree.enable');
  const { root } = await send('DOM.getDocument');
  const slides = JSON.parse(await run('JSON.stringify(Reveal.getSlides().map(s => Reveal.getIndices(s)))'));
  let worst = { size: 0 };
  for (const { h, v } of slides) {
    await run(`window.drawn = false; Reveal.slide(${h}, ${v || 0});
      requestAnimationFrame(() => requestAnimationFrame(() => { drawn = true; })); 0`);
    // Keep looking while whatever moves on a new slide is still moving. Sizes
    // are only settled once it is drawn: a layer not yet scaled counts ninefold.
    for (const end = Date.now() + 400; Date.now() < end;) {
      const drawn = await run('drawn');
      const { layers } = await send('LayerTree.layersForNode', { nodeId: root.nodeId });
      const size = Math.round(layers.reduce((sum, layer) => sum + layer.memory, 0) / 2 ** 20);
      if (drawn && size > worst.size) worst = { size, slide: `${h}/${v || 0}` };
    }
  }
  close();
  console.log(`${worst.size > LIMIT ? 'FAIL' : 'ok  '} ${url}: ${worst.size} MB at most, on slide ${worst.slide} of ${slides.length}`);
  return worst.size <= LIMIT;
}

(async () => {
  const phones = Object.values(JSON.parse(simctl('list', 'devices', 'available', '--json')).devices).flat()
    .filter(device => device.name.startsWith('iPhone'));
  const phone = phones.find(device => device.state === 'Booted') || phones.pop();
  if (phone.state !== 'Booted') simctl('bootstatus', phone.udid, '-b');
  const started = [
    spawn('node', ['tests/support/static-server.js'], { stdio: 'ignore' }),
    spawn('ios_webkit_debug_proxy', ['-s', 'unix:' + simctl('getenv', phone.udid, 'RWI_LISTEN_SOCKET'),
      '-c', `null:${PORT},:${PORT + 1}-${PORT + 19}`], { stdio: 'ignore' })
  ];
  let ok = true;
  try {
    for (const url of process.argv.length > 2 ? process.argv.slice(2) : DECKS) ok = await measure(phone.udid, url) && ok;
  } finally {
    started.forEach(child => child.kill());
    if (phone.state !== 'Booted') simctl('shutdown', phone.udid);
  }
  process.exit(ok ? 0 : 1);
})();
