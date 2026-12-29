/**
 * Visual check: render the fixture and the popup, write PNGs to
 * test/e2e/artifacts/. Read them — a green suite does not prove the overlay
 * sits on the right pixels or that the card is readable.
 *
 *   node test/e2e/screenshots.mjs            the fixture, for checking by eye
 *   node test/e2e/screenshots.mjs --readme   also redraws the README's images in docs/images/
 */
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { firefox } from 'playwright';

const root = join(import.meta.dirname, '..', '..');
const dist = join(root, 'dist');
const out = join(root, 'test', 'e2e', 'artifacts');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.aff': 'text/plain; charset=utf-8',
  '.dic': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
};

const { version } = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));

const STUB = `
  // The overlay's shadow root is closed; open it so this script can look in.
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) { return attachShadow.call(this, { ...init, mode: 'open' }); };
  window.__stubStorage = { personal: ['arvo', 'Squidleigh'], stats: { host: 'mail.google.com', words: 412, issues: 3, at: Date.now() } };
  window.__stubListeners = [];
  window.browser = {
    runtime: {
      id: 'spell-squid@test',
      getURL: (path) => location.origin + '/' + path.replace(/^\\//, ''),
      getManifest: () => ({ version: '${version}' }),
    },
    storage: {
      local: {
        get: async (defaults) => {
          const o = {};
          for (const [k, v] of Object.entries(defaults || {})) o[k] = k in window.__stubStorage ? window.__stubStorage[k] : v;
          return o;
        },
        set: async (patch) => {
          for (const [k, v] of Object.entries(patch)) window.__stubStorage[k] = v;
          for (const f of window.__stubListeners) f({}, 'local');
        },
      },
      onChanged: { addListener: (f) => window.__stubListeners.push(f) },
    },
  };
`;

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.startsWith('/fixtures/')
    ? join(root, 'test', 'fixtures', path.slice('/fixtures/'.length))
    : join(dist, path.replace(/^\//, ''));
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

await mkdir(out, { recursive: true });
const browser = await firefox.launch({ viewport: { width: 900, height: 620 } });

// 1. Marks over the compose body, card open.
const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
await page.addInitScript(STUB);
await page.goto(`${base}/fixtures/gmail-compose.html`);
await page.addScriptTag({ path: join(dist, 'content.js') });
await page.waitForFunction(() => {
  const host = document.querySelector('#spell-squid-host');
  return (host?.shadowRoot?.querySelectorAll('.mark').length ?? 0) >= 6;
});
await page.screenshot({ path: join(out, 'compose-marks.png') });
const point = await page.evaluate(() => {
  const mark = document.querySelector('#spell-squid-host').shadowRoot.querySelector('.mark[title="color"]');
  const box = mark.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
});
await page.mouse.click(point.x, point.y);
await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
await page.screenshot({ path: join(out, 'compose-card.png') });
console.log('card rows:', await page.evaluate(() => {
  const card = document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card');
  return [...card.querySelectorAll('.row-word')].map((row) => row.textContent);
}));
await page.close();

// 2. The toolbar popup at its real 340px width.
const popup = await browser.newPage({ viewport: { width: 340, height: 460 } });
await popup.addInitScript(STUB);
await popup.goto(`${base}/popup/popup.html`);
await popup.waitForTimeout(600);
await popup.screenshot({ path: join(out, 'popup.png'), fullPage: true });
console.log('popup height:', await popup.evaluate(() => ({
  scroll: document.documentElement.scrollHeight,
  body: document.body.getBoundingClientRect().height,
})));
await popup.close();

// 3. The README's images, at twice the size so they stay sharp.
if (process.argv.includes('--readme')) await readmeImages();

await browser.close();
server.close();
console.log(`screenshots → ${out}`);

async function readmeImages() {
  const images = join(root, 'docs', 'images');
  await mkdir(images, { recursive: true });
  const small = { width: 480, height: 320 };
  const shots = [
    { name: 'hero', word: 'color', size: { width: 900, height: 480 }, lines: [
      'Hi Sarah,', '', 'I recieved the report. Your welcome to share it with the the team.',
      'Its a great result and we should definately celebrate.', '',
      'The new color looks good too.', '', 'Cheers,', 'Alex'] },
    { name: 'australian', word: 'organize', size: small, lines: ['Can you organize the catering?'] },
    { name: 'typos', word: 'definately', size: small, lines: ['We will definately be there.'] },
    { name: 'word-choice', word: 'Its', size: small, lines: ['Its a lovely day for it.'] },
    { name: 'repeated', word: 'the', size: small, lines: ['I sent it to the the team.'] },
    { name: 'dictionary', word: 'Squidleigh', size: small, lines: ['See you at Squidleigh on Monday.'] },
  ];
  for (const shot of shots) {
    const context = await browser.newContext({ viewport: shot.size, deviceScaleFactor: 2 });
    const view = await context.newPage();
    await view.addInitScript(STUB.replace(/personal: \[.*?\]/, 'personal: []'));
    await view.goto(`${base}/fixtures/gmail-compose.html`);
    await view.evaluate((lines) => {
      const style = document.createElement('style');
      style.textContent = `.window { width: auto; margin: 20px; } .subject, .bar { display: none; }
        .Am { box-sizing: border-box; height: calc(100vh - 42px); padding: 14px 18px; font-size: 17px; }`;
      document.head.append(style);
      document.querySelector('.Am').replaceChildren(...lines.map((line) => {
        const div = document.createElement('div');
        div.append(line || document.createElement('br'));
        return div;
      }));
    }, shot.lines);
    await view.addScriptTag({ path: join(dist, 'content.js') });
    const spot = await (await view.waitForFunction((word) => {
      const marks = [...(document.querySelector('#spell-squid-host')?.shadowRoot?.querySelectorAll('.mark') ?? [])];
      const boxes = marks.filter((mark) => mark.title.includes(word))
        .map((mark) => mark.getBoundingClientRect());
      const box = boxes.at(-1);
      return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, shot.word)).jsonValue();
    await view.mouse.click(spot.x, spot.y);
    await view.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
    await view.screenshot({ path: join(images, `${shot.name}.png`), caret: 'hide' });
    await context.close();
  }

  const context = await browser.newContext({ viewport: { width: 510, height: 340 }, deviceScaleFactor: 2 });
  const view = await context.newPage();
  await view.addInitScript(STUB);
  await view.goto(`${base}/fixtures/gmail-compose.html`);
  await view.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.src = '/popup/popup.html';
    frame.style.cssText = 'display:block;width:340px;height:324px;margin:8px auto;border:0;border-radius:8px';
    document.body.replaceChildren(frame);
  });
  await view.frameLocator('iframe').locator('#words').getByText('Squidleigh').waitFor();
  await view.waitForTimeout(300);
  await view.screenshot({ path: join(images, 'popup.png') });
  await context.close();
  console.log(`README images → ${images}`);
}
