/**
 * End-to-end checks in a real Firefox.
 *
 *   npm run test:e2e
 *   node test/e2e/run.mjs --shard=1/3      one third of the suite
 *   node test/e2e/run.mjs "flagged word"   tests whose name contains this
 *
 * The extension is loaded the way a content script sees the page: the built
 * dist/content.js is injected into a fixture that mirrors Gmail's compose DOM,
 * with a stub `browser` API. That exercises the real overlay, segmenter,
 * mirror and replacement code paths in Gecko — everything except the
 * manifest-driven injection, which `npm run lint` covers.
 *
 * Scripts and fixtures live in the repo on purpose: re-running this must be a
 * single command with no manual steps.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefox } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist');
const fixtures = join(root, 'test', 'fixtures');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.aff': 'text/plain; charset=utf-8',
  '.dic': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
};

/* --------------------------------------------------------------- harness */

const STUB = `
  // The overlay's shadow root is closed. Open it here so the tests can look in;
  // one test loads the page without this to check that it really is closed.
  if (!location.hash.includes('closed')) {
    const attachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      return attachShadow.call(this, { ...init, mode: 'open' });
    };
  }
  window.__stubStorage = window.__stubStorage || { diagnostics: true };
  window.__stubListeners = window.__stubListeners || [];
  window.browser = {
    runtime: {
      id: 'spell-squid@test',
      getURL: (path) => location.origin + '/' + path.replace(/^\\//, ''),
      getManifest: () => ({ version: '0.1.0' }),
    },
    storage: {
      local: {
        get: async (defaults) => {
          const out = {};
          for (const [key, value] of Object.entries(defaults || {})) {
            out[key] = key in window.__stubStorage ? window.__stubStorage[key] : value;
          }
          return out;
        },
        set: async (patch) => {
          const changes = {};
          for (const [key, value] of Object.entries(patch)) {
            changes[key] = { oldValue: window.__stubStorage[key], newValue: value };
            window.__stubStorage[key] = value;
          }
          for (const listener of window.__stubListeners) listener(changes, 'local');
        },
      },
      onChanged: { addListener: (fn) => window.__stubListeners.push(fn) },
    },
  };
`;

const results = [];
let failures = 0;

/* `run.mjs --shard=1/3` runs a third of the suite, so shards can run side by
 * side; any other argument runs only the tests whose name contains it. */
const args = process.argv.slice(2);
const [shard, shards] = (args.find((arg) => arg.startsWith('--shard='))?.slice(8) ?? '1/1').split('/').map(Number);
const only = args.find((arg) => !arg.startsWith('--'));
let seen = 0;

async function test(name, fn) {
  seen += 1;
  if (seen % shards !== shard - 1 || (only && !name.includes(only))) return;
  process.stdout.write(`… ${name}\n`);
  try {
    await fn();
    results.push(`✔ ${name}`);
  } catch (error) {
    failures += 1;
    results.push(`✖ ${name}\n    ${String(error.message || error).split('\n').join('\n    ')}`);
  }
}

function serve() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = path.startsWith('/fixtures/')
        ? join(fixtures, normalize(path.slice('/fixtures/'.length)))
        : join(dist, normalize(path.replace(/^\//, '')));
      try {
        const body = await readFile(file);
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end('not found');
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/* --------------------------------------------------------------- helpers */

const marksIn = (page) => page.evaluate(() => {
  const host = document.querySelector('#spell-squid-host');
  if (!host?.shadowRoot) return [];
  return [...host.shadowRoot.querySelectorAll('.mark')].map((mark) => ({
    title: mark.title,
    left: Math.round(parseFloat(mark.style.left)),
    top: Math.round(parseFloat(mark.style.top)),
  }));
});

const markTitles = async (page) => (await marksIn(page)).map((m) => m.title.replace('Repeated word: ', '@'));

const cardState = (page) => page.evaluate(() => {
  const host = document.querySelector('#spell-squid-host');
  const card = host?.shadowRoot?.querySelector('.card');
  if (!card || card.hidden) return null;
  return {
    label: card.querySelector('.label')?.textContent,
    word: card.querySelector('.word')?.textContent,
    rows: [...card.querySelectorAll('.row-word')].map((row) => row.textContent),
    tags: [...card.querySelectorAll('.tag')].map((tag) => tag.textContent),
    actions: [...card.querySelectorAll('.action')].map((action) => action.textContent),
    left: Math.round(parseFloat(card.style.left)),
    top: Math.round(parseFloat(card.style.top)),
  };
});

/** Real mouse clicks throughout: the extension ignores synthetic ones. */
const cardClick = async (page, selector) => {
  const point = await page.evaluate((sel) => {
    const el = document.querySelector('#spell-squid-host').shadowRoot.querySelector(sel);
    if (!el) throw new Error(`no card element ${sel}`);
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, selector);
  await page.mouse.click(point.x, point.y);
};

/** Where to click to hit the first mark with this title (optionally inside `within`). */
const markPoint = (page, title, within = null) => page.evaluate(([wanted, scope]) => {
  const box = scope && document.querySelector(scope).getBoundingClientRect();
  const marks = [...document.querySelector('#spell-squid-host').shadowRoot.querySelectorAll('.mark')];
  const rects = marks.filter((mark) => mark.title === wanted).map((mark) => mark.getBoundingClientRect());
  const rect = rects.find((r) => !box || (r.top + r.height / 2 >= box.top && r.top + r.height / 2 <= box.bottom));
  if (!rect) throw new Error(`no mark "${wanted}"`);
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}, [title, within]);

const cardOpen = (page) => page.waitForFunction(() => {
  const card = document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card');
  return card && !card.hidden;
}, null, { timeout: 3000 });

const openCard = async (page, title, within = '.Am') => {
  const point = await markPoint(page, title, within);
  await page.mouse.click(point.x, point.y);
  await cardOpen(page);
};

const waitForMarks = (page, count = 1) => page.waitForFunction((min) => {
  const host = document.querySelector('#spell-squid-host');
  return (host?.shadowRoot?.querySelectorAll('.mark').length ?? 0) >= min;
}, count, { timeout: 8000 });

const bodyText = (page) => page.evaluate(() => document.querySelector('.Am').innerText.replace(/\s+/g, ' ').trim());

/**
 * Every mark must cover the word it belongs to — that is the click target —
 * and must not drift off it. The resize fixture gives each flagged word its own
 * span, so the expected box is the span's box. The slack is a few pixels of
 * pad; a stale mark is a full line out, which this catches.
 */
const marksOnWords = (page, slack = 6) => page.waitForFunction((limit) => {
  const host = document.querySelector('#spell-squid-host');
  const marks = [...(host?.shadowRoot?.querySelectorAll('.mark') ?? [])];
  if (marks.length < 3) return false;
  return marks.every((mark) => {
    const word = document.getElementById(`w-${mark.title}`);
    if (!word) return true;
    const hit = mark.getBoundingClientRect();
    const box = word.getBoundingClientRect();
    const covers = hit.left <= box.left && hit.top <= box.top
      && hit.right >= box.right && hit.bottom >= box.bottom;
    const hugs = hit.left >= box.left - limit && hit.top >= box.top - limit
      && hit.right <= box.right + limit && hit.bottom <= box.bottom + limit;
    return covers && hugs;
  });
}, slack, { timeout: 5000 });

const editorTop = (page) => page.evaluate(() => document.querySelector('.Am').getBoundingClientRect().top);

/* ------------------------------------------------------------------ main */

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await firefox.launch();

async function open(fixture, { storage = null } = {}) {
  const page = await browser.newPage();
  if (storage) await page.addInitScript(`window.__stubStorage = ${JSON.stringify(storage)};`);
  await page.addInitScript(STUB);
  await page.goto(`${base}/fixtures/${fixture}`);
  await page.addScriptTag({ path: join(dist, 'content.js') });
  await page.waitForFunction(() => (window.__spellSquid?.state?.sessions?.size ?? 0) > 0);
  return page;
}

try {
  await test('the dictionary loads in the page and is Australian English', async () => {
    const page = await open('gmail-compose.html');
    const info = await page.evaluate(() => ({
      colour: window.__spellSquid.getChecker().verdict('colour'),
      color: window.__spellSquid.getChecker().verdict('color'),
      suggest: window.__spellSquid.getChecker().suggest('color')[0],
    }));
    assert.equal(info.colour, 'good');
    assert.equal(info.color, 'bad');
    assert.equal(info.suggest, 'colour');
    await page.close();
  });

  await test('gmail compose body is underlined, non-editable regions are not', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    const titles = await markTitles(page);
    // body: recieve, color, wonderfull, teh, "is is"; subject: color.
    // The signature is contenteditable=false, the URL and email are masked,
    // "Sarah" is a name, and "colour" is split across nodes on purpose.
    assert.deepEqual(
      titles.sort(),
      ['@is', 'color', 'color', 'recieve', 'teh', 'wonderfull'].sort(),
    );
    await page.close();
  });

  await test('the editor markup is never modified', async () => {
    const page = await open('gmail-compose.html');
    const before = await page.evaluate(() => document.querySelector('.Am').innerHTML);
    await waitForMarks(page, 5);
    const after = await page.evaluate(() => document.querySelector('.Am').innerHTML);
    assert.equal(after, before, 'compose body HTML changed');
    const inside = await page.evaluate(() => document.querySelector('.Am').querySelectorAll('[data-spell-squid]').length);
    assert.equal(inside, 0);
    await page.close();
  });

  await test('the subject input is measured through the mirror', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 1);
    const fieldMarks = (await marksIn(page)).filter((mark) => mark.title === 'color');
    assert.equal(fieldMarks.length, 2, 'one mark in the body, one in the subject');
    const subjectMark = await page.evaluate(() => {
      const host = document.querySelector('#spell-squid-host');
      const input = document.querySelector('input[name="subjectbox"]');
      const box = input.getBoundingClientRect();
      const marks = [...host.shadowRoot.querySelectorAll('.mark')].filter((m) => m.title === 'color');
      const inField = marks.map((m) => ({
        top: parseFloat(m.style.top),
        left: parseFloat(m.style.left),
      })).filter((m) => m.top >= box.top - 2 && m.top <= box.bottom + 2);
      return { box: { top: box.top, bottom: box.bottom }, inField };
    });
    assert.equal(subjectMark.inField.length, 1, 'subject mark should sit on the input line');
    await page.close();
  });

  await test('clicking a squiggle opens the card with the Australian form first', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await openCard(page, 'color');
    const card = await cardState(page);
    assert.equal(card.word, 'color');
    assert.equal(card.label, 'American spelling');
    assert.equal(card.rows[0], 'colour');
    assert.deepEqual(card.tags, ['AU']);
    assert.deepEqual(card.actions, ['Add to dictionary', 'Ignore']);
    assert.ok(card.top > 0 && card.left >= 8, `card placed at ${card.left},${card.top}`);
    await page.close();
  });

  await test('the whole word is the click target, not a 5 px strip under it', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    const target = await page.evaluate(() => {
      const host = document.querySelector('#spell-squid-host');
      const mark = [...host.shadowRoot.querySelectorAll('.mark')].find((m) => m.title === 'color');
      const rect = mark.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    });
    // The word's line box is ~16 px tall here; a strip target would be 5 px.
    assert.ok(target.height >= 14, `click target is ${Math.round(target.height)}px tall`);
    assert.ok(target.width >= 30, `click target is ${Math.round(target.width)}px wide`);

    // Click the top of the word — over the letters, far above the squiggle.
    await page.mouse.click(target.left + target.width / 2, target.top + 3);
    await cardOpen(page);
    const card = await cardState(page);
    assert.equal(card.word, 'color');
    await page.close();
  });

  await test('picking a suggestion replaces the word and fires an input event', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await openCard(page, 'color');
    await page.evaluate(() => { window.__inputEvents.length = 0; });
    await cardClick(page, '.row');
    await page.waitForFunction(() => document.querySelector('.Am').innerText.includes('colour'));
    const text = await bodyText(page);
    assert.ok(text.includes('the colour report'), text);
    assert.ok(!text.includes('the color report'), 'old spelling survived');
    const events = await page.evaluate(() => window.__inputEvents.slice());
    assert.ok(events.length >= 1, 'no input event reached the editor');
    // The subject line still says "color" — that mark must survive; the body
    // one must not.
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      const remaining = [...host.shadowRoot.querySelectorAll('.mark')].filter((m) => m.title === 'color');
      return remaining.length === 1;
    }, null, { timeout: 5000 });
    const remaining = (await marksIn(page)).filter((mark) => mark.title === 'color');
    assert.equal(remaining.length, 1, 'body mark should be gone, subject mark stays');
    const subjectBox = await page.evaluate(() => {
      const box = document.querySelector('input[name="subjectbox"]').getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    });
    assert.ok(remaining[0].top >= subjectBox.top - 2 && remaining[0].top <= subjectBox.bottom + 2,
      'the surviving mark should be the subject line');
    await page.close();
  });

  await test('adding to the personal dictionary persists and clears the mark', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await openCard(page, 'wonderfull');
    await cardClick(page, '[data-action="add"]');
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return ![...host.shadowRoot.querySelectorAll('.mark')].some((m) => m.title === 'wonderfull');
    });
    const personal = await page.evaluate(() => window.__stubStorage.personal);
    assert.deepEqual(personal, ['wonderfull']);
    await page.close();
  });

  await test('a repeated word offers Remove word and fixes it', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await openCard(page, 'Repeated word: is');
    const card = await cardState(page);
    assert.equal(card.label, 'Repeated word');
    assert.deepEqual(card.actions, ['Remove word', 'Ignore']);
    await cardClick(page, '[data-action="remove"]');
    await page.waitForFunction(() => !document.querySelector('.Am').innerText.includes('is is'));
    const text = await bodyText(page);
    assert.ok(text.includes('numbers is fine'), text);
    await page.close();
  });

  await test('typing triggers a fresh check', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await page.evaluate(() => {
      const input = document.querySelector('input[name="subjectbox"]');
      input.value = '';
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '' }));
      const body = document.querySelector('.Am');
      body.innerHTML = '<div>Totally new text with definately and a color.</div>';
      body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'x' }));
    });
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return [...host.shadowRoot.querySelectorAll('.mark')].some((m) => m.title === 'definately');
    }, null, { timeout: 8000 });
    const titles = await markTitles(page);
    assert.deepEqual(titles.sort(), ['color', 'definately'].sort());
    await page.close();
  });

  await test('escape closes the card', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await openCard(page, 'color');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
    await page.close();
  });

  await test('disabling from storage clears every mark', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await page.evaluate(() => {
      window.__stubStorage.enabled = false;
      for (const listener of window.__stubListeners) {
        listener({ enabled: { oldValue: true, newValue: false } }, 'local');
      }
    });
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return host.shadowRoot.querySelectorAll('.mark').length === 0;
    });
    await page.close();
  });

  await test('the page-visible diagnostics attribute names the compose body', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    const stats = await page.evaluate(() => JSON.parse(document.documentElement.getAttribute('data-spell-squid-stats')));
    assert.ok(stats.editors.some((entry) => entry.startsWith('ce:') && entry.includes('Message Body')),
      `editors: ${JSON.stringify(stats.editors)}`);
    assert.ok(stats.editors.some((entry) => entry.startsWith('field:') && /subject/i.test(entry)),
      `editors: ${JSON.stringify(stats.editors)}`);
    assert.ok(stats.issues >= 6, `issues: ${stats.issues}`);
    assert.ok(stats.words > 20, `words: ${stats.words}`);
    assert.equal(stats.marked, 2, 'both the body and the subject should be marked');
    // The hidden `hist_state` input must not be attached.
    assert.equal(stats.editors.length, 2, `editors: ${JSON.stringify(stats.editors)}`);
    assert.ok(Array.isArray(stats.candidates) && stats.candidates.length > 0);
    await page.close();
  });

  await test('an unmatched name is underlined with no suggestions offered', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await page.evaluate(() => {
      const body = document.querySelector('.Am');
      body.innerHTML = '<div>Ask Squidleigh about the colour.</div>';
      body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'x' }));
    });
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return [...host.shadowRoot.querySelectorAll('.mark')].some((m) => m.title === 'Squidleigh');
    }, null, { timeout: 8000 });

    await openCard(page, 'Squidleigh');
    const card = await cardState(page);
    assert.equal(card.label, 'Not in dictionary');
    assert.equal(card.word, 'Squidleigh');
    assert.deepEqual(card.rows, [], 'no suggestions for an unmatched word');
    assert.deepEqual(card.actions, ['Add to dictionary', 'Ignore']);
    await page.close();
  });

  await test('an editable document with no contenteditable attribute is discovered', async () => {
    const page = await open('designmode-editor.html');
    // No selector can find this editor: the page has designMode on and no
    // contenteditable attribute anywhere. Only the caret reveals it.
    const before = await page.evaluate(() => document.querySelectorAll('[contenteditable]').length);
    assert.equal(before, 0, 'fixture must not have a contenteditable attribute');
    await page.mouse.click(120, 120);
    await page.keyboard.type('I recieve the color report.');
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return (host?.shadowRoot?.querySelectorAll('.mark').length ?? 0) >= 2;
    }, null, { timeout: 8000 });
    const stats = await page.evaluate(() => JSON.parse(document.documentElement.getAttribute('data-spell-squid-stats')));
    assert.ok(stats.editors.length >= 1, `editors: ${JSON.stringify(stats.editors)}`);
    assert.ok(stats.words > 0, `words: ${stats.words}`);
    assert.ok(stats.issues >= 2, `issues: ${stats.issues}`);
    assert.ok(String(stats.focus).includes('on=true'), `focus: ${stats.focus}`);
    await page.close();
  });

  await test('marks follow the text when a scrolled thread moves', async () => {
    const page = await open('gmail-scroll.html');
    await waitForMarks(page, 4);
    const before = await marksIn(page);
    await page.evaluate(() => { document.querySelector('.thread').scrollTop = 120; });
    await page.waitForFunction((top) => {
      const host = document.querySelector('#spell-squid-host');
      const first = host.shadowRoot.querySelector('.mark');
      return first && parseFloat(first.style.top) < top - 50;
    }, Math.max(...before.map((m) => m.top)), { timeout: 5000 });
    const after = await marksIn(page);
    assert.ok(after.length > 0, 'marks disappeared after scrolling');
    await page.close();
  });

  await test('marks follow the text when the compose window resizes on blur', async () => {
    const page = await open('gmail-compose-resize.html');
    await waitForMarks(page, 4);
    await marksOnWords(page);

    // Focus the recipient field: Gmail grows the Cc/Bcc row and every line of
    // the body moves down. Nothing resizes, so no window `resize` fires.
    const collapsedTop = await editorTop(page);
    await page.locator('input.to').click();
    await page.waitForFunction((top) => document.querySelector('.Am').getBoundingClientRect().top > top + 20,
      collapsedTop, { timeout: 3000 });
    await marksOnWords(page);
    const expandedTop = await editorTop(page);
    assert.ok(expandedTop > collapsedTop + 20, `body moved ${collapsedTop} → ${expandedTop}`);

    // Click off the recipients: the row collapses and the text moves back up.
    await page.locator('.bar').click();
    await page.waitForFunction((top) => document.querySelector('.Am').getBoundingClientRect().top < top - 20,
      expandedTop, { timeout: 3000 });
    await marksOnWords(page);
    const settledTop = await editorTop(page);
    assert.ok(Math.abs(settledTop - collapsedTop) <= 2, `body at ${settledTop}, expected ${collapsedTop}`);
    await page.close();
  });

  await test('the suggestion card follows its word when the layout shifts', async () => {
    const page = await open('gmail-compose-resize.html');
    await waitForMarks(page, 4);
    await marksOnWords(page);
    await openCard(page, 'color');
    const read = () => page.evaluate(() => {
      const host = document.querySelector('#spell-squid-host');
      const card = host.shadowRoot.querySelector('.card');
      const mark = [...host.shadowRoot.querySelectorAll('.mark')].find((m) => m.title === 'color');
      return {
        open: !card.hidden,
        cardTop: Math.round(parseFloat(card.style.top)),
        markBottom: Math.round(mark.getBoundingClientRect().bottom),
      };
    });
    const before = await read();
    assert.ok(before.open, 'card did not open');
    assert.ok(Math.abs(before.cardTop - (before.markBottom + 6)) <= 2,
      `card at ${before.cardTop}, mark ends at ${before.markBottom}`);

    // Focus without a pointer event, so the card has no reason to close: it
    // must move with the word instead of sitting where the word used to be.
    await page.evaluate(() => document.querySelector('.to').focus());
    await marksOnWords(page);
    const after = await read();
    assert.ok(after.open, 'the card closed instead of moving');
    assert.ok(after.markBottom > before.markBottom + 20, `mark did not move: ${before.markBottom} → ${after.markBottom}`);
    assert.ok(Math.abs(after.cardTop - (after.markBottom + 6)) <= 2,
      `card at ${after.cardTop}, mark ends at ${after.markBottom}`);
    await page.close();
  });
  await test('context-aware word choice is flagged and correctable', async () => {
    const page = await open('context-checks.html');
    await waitForMarks(page, 8);
    const stats = await page.evaluate(() => JSON.parse(document.documentElement.getAttribute('data-spell-squid-stats')));
    assert.ok(stats.issues >= 10, `issues: ${stats.issues}`);

    // "Its a lovely day" — every word is spelled correctly, but "Its" is wrong.
    await openCard(page, 'Wrong word? Its → It\'s');
    const card = await cardState(page);
    assert.equal(card.label, 'Wrong word?');
    assert.equal(card.word, 'Its');
    assert.deepEqual(card.rows, ["It's"]);
    // "Its" is in the dictionary already; adding it would change nothing.
    assert.deepEqual(card.actions, ['Ignore']);
    // Picking the correction rewrites the word and fires an input event.
    await page.evaluate(() => { window.__inputEvents.length = 0; });
    await cardClick(page, '.row');
    await page.waitForFunction(() => document.querySelector('.Am').innerText.includes("It's a lovely day"));
    const events = await page.evaluate(() => window.__inputEvents.slice());
    assert.ok(events.length >= 1, 'no input event reached the editor');
    await page.close();
  });

  await test('capitalisation, article and cross-block repeats are flagged', async () => {
    const page = await open('context-checks.html');
    await waitForMarks(page, 8);
    const titles = (await marksIn(page)).map((m) => m.title);
    assert.ok(titles.includes('Capitalise: World'), `titles: ${JSON.stringify(titles)}`);
    assert.ok(titles.includes('Capitalise: I'), `titles: ${JSON.stringify(titles)}`);
    assert.ok(titles.includes('Article: A → An'), `titles: ${JSON.stringify(titles)}`);
    assert.ok(titles.includes('Article: An → A'), `titles: ${JSON.stringify(titles)}`);
    // "the" at the end of one line and the start of the next is a repeat.
    assert.ok(titles.includes('Repeated word: the'), `titles: ${JSON.stringify(titles)}`);

    // The capitalisation card offers the capitalised word.
    await openCard(page, 'Capitalise: World');
    const card = await cardState(page);
    assert.equal(card.label, 'Capitalisation');
    assert.deepEqual(card.rows, ['World']);
    await page.close();
  });

  await test('the editor markup is never modified by the context checks', async () => {
    const page = await open('context-checks.html');
    const before = await page.evaluate(() => document.querySelector('.Am').innerHTML);
    await waitForMarks(page, 8);
    const after = await page.evaluate(() => document.querySelector('.Am').innerHTML);
    assert.equal(after, before, 'compose body HTML changed');
    const inside = await page.evaluate(() => document.querySelector('.Am').querySelectorAll('[data-spell-squid]').length);
    assert.equal(inside, 0);
    await page.close();
  });
  /* ------------------------------------------------- clicks and the caret */

  const caretIn = (page) => page.evaluate(() => {
    const selection = getSelection();
    return { text: selection.anchorNode?.nodeValue, offset: selection.anchorOffset, collapsed: selection.isCollapsed };
  });

  await test('a click in a flagged word puts the caret there, and typing continues from it', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    // Between "wonder" and "full" of "wonderfull".
    const point = await page.evaluate(() => {
      const node = [...document.querySelectorAll('.Am div')].map((d) => d.lastChild)
        .find((n) => n?.nodeValue?.includes('wonderfull'));
      const range = document.createRange();
      const at = node.nodeValue.indexOf('wonderfull') + 6;
      range.setStart(node, at);
      range.setEnd(node, at);
      const box = range.getBoundingClientRect();
      return { x: box.left, y: box.top + box.height / 2, at };
    });
    await page.mouse.click(point.x, point.y);
    await cardOpen(page);
    const caret = await caretIn(page);
    assert.ok(caret.collapsed && caret.text.includes('wonderfull'), JSON.stringify(caret));
    assert.equal(caret.offset, point.at, 'caret should be where the click landed');
    assert.equal(await page.evaluate(() => document.activeElement.className.includes('Am')), true);

    // Typing goes to the word, and dismisses the card.
    await page.keyboard.type('X');
    assert.ok((await bodyText(page)).includes('wonderXfull'), await bodyText(page));
    assert.equal(await cardState(page), null, 'the card should close when typing resumes');
    await page.close();
  });

  await test('double-click selects a flagged word, and a second click only moves the caret', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    const point = await markPoint(page, 'recieve', '.Am');
    await page.mouse.dblclick(point.x, point.y);
    assert.equal(await page.evaluate(() => getSelection().toString().trim()), 'recieve');
    assert.equal(await cardState(page), null, 'a double-click is a selection, not a request for the card');

    await page.waitForTimeout(600); // past the double-click interval
    await page.mouse.click(point.x, point.y);
    await cardOpen(page);
    await page.waitForTimeout(600);
    await page.mouse.click(point.x + 8, point.y);
    assert.equal(await cardState(page), null, 'clicking the open word again should close the card');
    assert.equal((await caretIn(page)).collapsed, true);
    await page.close();
  });

  await test('dragging across a flagged word selects text', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    const point = await markPoint(page, 'recieve', '.Am');
    await page.mouse.move(point.x - 15, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 15, point.y, { steps: 4 });
    await page.mouse.up();
    assert.ok((await page.evaluate(() => getSelection().toString())).length > 1);
    assert.equal(await cardState(page), null);
    await page.close();
  });

  /* ------------------------------------------------------------ regressions */

  await test('the card acts on the editor it was opened from, not the first one', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    await openCard(page, 'recieve', '.Am');
    await page.keyboard.press('Escape');
    await openCard(page, 'color', 'input[name="subjectbox"]');
    await cardClick(page, '.row');
    await page.waitForFunction(() => document.querySelector('input[name="subjectbox"]').value.includes('colour'));
    assert.equal(await page.evaluate(() => document.querySelector('input[name="subjectbox"]').value), 'Quarterly colour figures');
    assert.ok((await bodyText(page)).includes('recieve the color report'), 'the body must be untouched');
    // The replacement is an ordinary edit: undo restores it.
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => document.querySelector('input[name="subjectbox"]').value), 'Quarterly color figures');
    await page.close();
  });

  await test('replacing a styled word keeps the spaces around it', async () => {
    const cases = {
      'I <b>recieve</b> the report': ['recieve', 'I receive the report'],
      'the <b>colo</b>r report': ['color', 'the colour report'],
      'the colo<b>r</b> report': ['color', 'the colour report'],
      'the <b>col</b><i>or</i> report': ['color', 'the colour report'],
      'it <b>is</b> <i>is</i> fine': ['Repeated word: is', 'it is fine'],
      '<b>recieve</b>': ['recieve', 'receive'],
    };
    const page = await open('gmail-compose.html');
    for (const [html, [title, want]] of Object.entries(cases)) {
      await page.evaluate((markup) => {
        const body = document.querySelector('.Am');
        body.innerHTML = `<div>${markup}</div>`;
        window.__spellSquid.state.sessions.get(body).check();
      }, html);
      await openCard(page, title);
      await cardClick(page, title.startsWith('Repeated') ? '[data-action="remove"]' : '.row');
      assert.equal(await bodyText(page), want, html);
    }
    await page.close();
  });

  await test('escape closes the card without reaching the page', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    await page.evaluate(() => {
      window.__escapes = 0;
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__escapes += 1; }, true);
    });
    await openCard(page, 'recieve');
    await page.keyboard.press('Escape');
    assert.equal(await cardState(page), null);
    assert.equal(await page.evaluate(() => window.__escapes), 0, 'Gmail would have closed the compose window');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__escapes), 1, 'with no card open, Escape belongs to the page');
    await page.close();
  });

  await test('a page script cannot read the overlay or press its buttons', async () => {
    const page = await open('gmail-compose.html#closed');
    await page.waitForFunction(() => document.querySelector('#spell-squid-host'));
    assert.equal(await page.evaluate(() => document.querySelector('#spell-squid-host').shadowRoot), null);
    await page.close();

    const open2 = await open('gmail-compose.html');
    await waitForMarks(open2, 6);
    await openCard(open2, 'recieve');
    await open2.evaluate(() => {
      document.querySelector('#spell-squid-host').shadowRoot.querySelector('[data-action="add"]').click();
    });
    await open2.waitForTimeout(100);
    assert.equal(await open2.evaluate(() => window.__stubStorage.personal), undefined);
    await open2.close();
  });

  await test('nothing identifies the install, and diagnostics are off by default', async () => {
    const page = await open('gmail-compose.html', { storage: {} });
    await waitForMarks(page, 6);
    const { html, attributes } = await page.evaluate(() => ({
      html: [...document.querySelectorAll('style')].map((s) => s.textContent).join(''),
      attributes: document.documentElement.getAttributeNames().filter((n) => n.includes('spell-squid')),
    }));
    assert.ok(!html.includes('SpellSquid'), 'a font URL would expose the per-install extension UUID');
    assert.deepEqual(attributes, []);
    await page.close();
  });

  await test('turning the extension off gives the page its spellcheck back', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    const native = () => page.evaluate(() => document.querySelector('.Am').getAttribute('spellcheck'));
    assert.equal(await native(), 'false');
    await page.evaluate(() => window.browser.storage.local.set({ enabled: false }));
    assert.equal(await native(), 'true');
    assert.equal(await page.evaluate(() => window.__spellSquid.state.sessions.size), 0);
    await page.evaluate(() => window.browser.storage.local.set({ enabled: true }));
    await waitForMarks(page, 6);
    await page.close();
  });

  await test('marks in a caret-discovered editor outlive its focus', async () => {
    const page = await open('caret-editor.html');
    assert.equal(await page.evaluate(() => document.querySelectorAll('[contenteditable]').length), 0);
    await page.locator('#body').click();
    await page.keyboard.type('I recieve the color report.');
    await waitForMarks(page, 2);
    await page.locator('#subject').click();
    await page.waitForTimeout(900); // long enough for the focus-triggered rescan
    assert.equal((await marksIn(page)).length, 2, 'marks vanished when focus moved to the subject');
    await page.close();
  });

  await test('fields that never hold prose are not read', async () => {
    const page = await open('fields.html');
    await waitForMarks(page, 3);
    await page.locator('#reveal').click();
    await page.locator('#secret').click();
    await page.waitForTimeout(900);
    const attached = await page.evaluate(() => [...window.__spellSquid.state.sessions.keys()].map((el) => el.id).sort());
    assert.deepEqual(attached, ['boxed', 'research', 'tall']);
    await page.close();
  });

  await test('field marks sit on their words whatever the page CSS does', async () => {
    const page = await open('fields.html');
    await waitForMarks(page, 3);
    for (const id of ['tall', 'boxed']) {
      const { mark, field } = await page.evaluate((fieldId) => {
        const box = document.getElementById(fieldId).getBoundingClientRect();
        const marks = [...document.querySelector('#spell-squid-host').shadowRoot.querySelectorAll('.mark')]
          .map((m) => m.getBoundingClientRect())
          .filter((m) => m.top + m.height / 2 > box.top && m.top + m.height / 2 < box.bottom);
        return { mark: marks[0] && marks[0].toJSON(), field: box.toJSON() };
      }, id);
      assert.ok(mark, `${id} has no mark`);
      if (id === 'tall') {
        const offCentre = (mark.top + mark.bottom) / 2 - (field.top + field.bottom) / 2;
        assert.ok(Math.abs(offCentre) <= 3, `mark is ${offCentre}px off the centred text`);
      } else {
        // "teh" wraps to the second line only when the mirror has the field's width.
        assert.ok(mark.left - field.left < 40, `mark at ${mark.left - field.left}px, expected the line start`);
      }
    }
    await page.close();
  });

  await test('field marks line up with their words inside padding and borders', async () => {
    const page = await open('fields.html');
    await waitForMarks(page, 3);
    for (const id of ['tall', 'boxed']) {
      const { mark, word } = await page.evaluate(async (fieldId) => {
        const field = document.getElementById(fieldId);
        field.style.cssText += ';padding:6px 20px 6px 34px;border:5px solid;text-align:left;text-indent:0;letter-spacing:0';
        field.value = 'We recieve it';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => { setTimeout(resolve, 700); });
        const session = window.__spellSquid.state.sessions.get(field);
        const { el } = window.__spellSquid.state.overlay.groups.get(session);
        const box = el.firstElementChild.getBoundingClientRect();
        const pen = document.createElement('canvas').getContext('2d');
        const style = getComputedStyle(field);
        pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const left = field.getBoundingClientRect().left + 5 + 34 + pen.measureText('We ').width;
        // A mark is padded by 2px on each side of its word.
        return {
          mark: { left: box.left + 2, right: box.right - 2 },
          word: { left, right: left + pen.measureText('recieve').width },
        };
      }, id);
      for (const edge of ['left', 'right']) {
        assert.ok(Math.abs(mark[edge] - word[edge]) <= 2, `${id}: ${edge} edge at ${mark[edge]}, word at ${word[edge]}`);
      }
    }
    await page.close();
  });

  await test('typing in a field never searches for suggestions', async () => {
    const page = await open('fields.html');
    await waitForMarks(page, 3);
    const { searches, issues } = await page.evaluate(async () => {
      const checker = window.__spellSquid.getChecker();
      const suggest = checker.suggest.bind(checker);
      let count = 0;
      checker.suggest = (...input) => { count += 1; return suggest(...input); };
      const field = document.getElementById('boxed');
      field.value = 'I recieve seperate reports';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => { setTimeout(resolve, 700); });
      return { searches: count, issues: window.__spellSquid.state.sessions.get(field).issues.length };
    });
    assert.equal(issues, 2);
    assert.equal(searches, 0, `${searches} searches ran while typing`);
    await page.close();
  });

  await test('a word is never replaced after the text under it changed', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    const result = await page.evaluate(() => {
      const input = document.querySelector('input[name="subjectbox"]');
      const session = window.__spellSquid.state.sessions.get(input);
      const [issue] = session.issues;
      input.value = 'Something else entirely';
      session.replace(issue, 'colour');
      return input.value;
    });
    assert.equal(result, 'Something else entirely');
    await page.close();
  });

  await test('closed editors are released', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 6);
    await page.evaluate(() => document.querySelector('.Am').remove());
    await page.waitForFunction(() => window.__spellSquid.state.sessions.size === 1, null, { timeout: 3000 });
    assert.equal(await page.evaluate(() => window.__spellSquid.state.overlay.groups.size), 1);
    await page.close();
  });

  await test('a new editor is found on a page that never stops changing', async () => {
    const page = await open('gmail-compose.html');
    await page.evaluate(() => {
      const ticker = document.body.appendChild(document.createElement('div'));
      setInterval(() => ticker.replaceChildren(document.createElement('b')), 50);
      const area = document.createElement('textarea');
      area.id = 'late';
      area.value = 'teh late one';
      document.body.append(area);
    });
    await page.waitForFunction(() => window.__spellSquid.state.sessions.has(document.getElementById('late')), null, { timeout: 3000 });
    await page.close();
  });

  await test('the dictionary is not loaded until there is something to check', async () => {
    const page = await open('fields.html#empty');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__spellSquid.state.checker), null);
    await page.close();
  });

  await test('the popup shows the last check and edits the personal dictionary', async () => {
    const page = await browser.newPage();
    await page.addInitScript(`window.__stubStorage = { personal: ['Zorp'], lastError: { message: 'old', at: 1 },
      stats: { host: 'mail.google.com', words: 412, issues: 3, at: 2 } };`);
    await page.addInitScript(STUB);
    await page.goto(`${base}/popup/popup.html`);
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('412 words'));
    await page.fill('#new-word', 'blorp Zorp quux');
    await page.click('#add button');
    await page.waitForFunction(() => document.querySelectorAll('#words .word').length === 3);
    await page.click('[title="Remove Zorp"]');
    await page.waitForFunction(() => document.querySelectorAll('#words .word').length === 2);
    assert.deepEqual(await page.evaluate(() => window.__stubStorage.personal), ['blorp', 'quux']);
    await page.close();
  });
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${results.join('\n')}\n`);
console.log(failures === 0
  ? `all ${results.length} e2e checks passed`
  : `${failures} of ${results.length} e2e checks failed`);
process.exit(failures === 0 ? 0 : 1);