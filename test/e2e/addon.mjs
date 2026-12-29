/**
 * The real add-on, installed in a real Firefox.
 *
 *   node test/e2e/addon.mjs
 *
 * run.mjs injects content.js into the page with a stub API, which covers the
 * behaviour but not the packaging. This installs dist/ as a temporary add-on
 * over the remote debugging protocol and drives the Gmail fixture, so it covers
 * the manifest, the content-script sandbox and the real storage API.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefox } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const freePort = () => new Promise((resolve) => {
  const probe = createTcpServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

/** Install a temporary add-on. Packets are `<byte length>:<json>`. */
function installAddon(port, addonPath) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    const send = (packet) => {
      const body = Buffer.from(JSON.stringify(packet));
      socket.write(`${body.length}:`);
      socket.write(body);
    };
    let buffer = Buffer.alloc(0);
    socket.on('error', reject);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const colon = buffer.indexOf(':');
        const length = Number(buffer.subarray(0, colon));
        if (colon < 0 || buffer.length < colon + 1 + length) return;
        const packet = JSON.parse(buffer.subarray(colon + 1, colon + 1 + length));
        buffer = buffer.subarray(colon + 1 + length);
        if (packet.applicationType) send({ to: 'root', type: 'getRoot' });
        else if (packet.addonsActor) send({ to: packet.addonsActor, type: 'installTemporaryAddon', addonPath });
        else if (packet.addon || packet.error) {
          socket.end();
          if (packet.addon) resolve(packet.addon);
          else reject(new Error(`${packet.error}: ${packet.message}`));
        }
      }
    });
  });
}

const fixture = await readFile(join(root, 'test/fixtures/gmail-compose.html'));
const server = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fixture));
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

const debugPort = await freePort();
const browser = await firefox.launch({
  args: ['-start-debugger-server', String(debugPort)],
  firefoxUserPrefs: {
    'devtools.debugger.remote-enabled': true,
    'devtools.debugger.prompt-connection': false,
  },
});

try {
  let addon;
  for (let attempt = 0; !addon; attempt += 1) {
    try {
      addon = await installAddon(debugPort, join(root, 'dist'));
    } catch (error) {
      if (error.code !== 'ECONNREFUSED' || attempt > 20) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 250); });
    }
  }
  assert.equal(addon.id, 'spell-squid@raresquid.github.io');

  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => document.querySelector('#spell-squid-host'), null, { timeout: 10000 });
  console.log('✔ the manifest injects the content script and it finds the editor');

  assert.deepEqual(await page.evaluate(() => ({
    shadow: document.querySelector('#spell-squid-host').shadowRoot,
    global: typeof window.__spellSquid,
    native: document.querySelector('.Am').getAttribute('spellcheck'),
  })), { shadow: null, global: 'undefined', native: 'false' });
  console.log('✔ the page sees neither the overlay nor the content script');

  // The card cannot be inspected from here, so aim by geometry: it opens 6 px
  // under the word, and its first suggestion is about 50 px further down.
  const word = await page.evaluate(() => {
    const box = [...document.querySelectorAll('.Am span')].find((el) => el.textContent === 'recieve').getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, left: box.left, bottom: box.bottom };
  });
  await page.mouse.click(word.x, word.y);
  assert.equal(await page.evaluate(() => getSelection().anchorNode.nodeValue), 'recieve');
  console.log('✔ clicking a flagged word puts the caret in it');
  await page.waitForTimeout(500); // the first card builds the sound-alike index
  await page.mouse.click(word.left + 40, word.bottom + 60);
  await page.waitForFunction(() => document.querySelector('.Am').innerText.replace(/\s+/g, ' ').includes('I receive the color report'), null, { timeout: 5000 });
  assert.ok(await page.evaluate(() => window.__inputEvents.length > 0), 'no input event reached the editor');
  console.log('✔ picking a suggestion replaces the word and tells the page');

  // An update reloads the add-on under open tabs. The new copy must take over.
  await page.evaluate(() => { window.__oldHost = document.querySelector('#spell-squid-host'); });
  await installAddon(debugPort, join(root, 'dist'));
  await page.waitForFunction(() => {
    const hosts = document.querySelectorAll('#spell-squid-host');
    return hosts.length === 1 && hosts[0] !== window.__oldHost;
  }, null, { timeout: 10000 });
  console.log('✔ an open tab keeps working after the add-on reloads');
} finally {
  await browser.close();
  server.close();
}
