/**
 * End-to-end checks in a real Firefox.
 *
 *   npm run test:e2e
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
  window.__stubStorage = window.__stubStorage || {};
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

async function test(name, fn) {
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

const cardClick = (page, selector) => page.evaluate((sel) => {
  const host = document.querySelector('#spell-squid-host');
  const el = host.shadowRoot.querySelector(sel);
  if (!el) throw new Error(`no card element ${sel}`);
  el.click();
}, selector);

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

async function open(fixture) {
  const page = await browser.newPage();
  await page.addInitScript(STUB);
  await page.goto(`${base}/fixtures/${fixture}`);
  await page.addScriptTag({ path: join(dist, 'content.js') });
  await page.waitForFunction(() => (window.__spellSquid?.state?.sessions?.size ?? 0) > 0);
  await page.waitForFunction(() => document.querySelector('#spell-squid-host') !== null);
  return page;
}

try {
  await test('the dictionary loads in the page and is Australian English', async () => {
    const page = await open('gmail-compose.html');
    const info = await page.evaluate(() => ({
      size: window.__spellSquid.state.checker.dictionarySize,
      colour: window.__spellSquid.state.checker.verdict('colour'),
      color: window.__spellSquid.state.checker.verdict('color'),
      suggest: window.__spellSquid.state.checker.suggest('color')[0],
    }));
    assert.ok(info.size > 40000, `dictionary size ${info.size}`);
    assert.equal(info.colour, 'good');
    assert.equal(info.color, 'bad');
    assert.equal(info.suggest, 'colour');
    await page.close();
  });

  await test('gmail compose body is underlined, non-editable regions are not', async () => {
    const page = await open('gmail-compose.html');
    await page.waitForFunction(() => {
      const host = document.querySelector('#spell-squid-host');
      return host.shadowRoot.querySelectorAll('.mark').length >= 6;
    }, null, { timeout: 8000 });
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
    await page.locator('.mark[title="color"]').first().click();
    await page.waitForFunction(() => {
      const card = document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card');
      return card && !card.hidden;
    });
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
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
    const card = await cardState(page);
    assert.equal(card.word, 'color');
    await page.close();
  });

  await test('picking a suggestion replaces the word and fires an input event', async () => {
    const page = await open('gmail-compose.html');
    await waitForMarks(page, 5);
    await page.locator('.mark[title="color"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
    await page.evaluate(() => {
      window.__inputEvents.length = 0;
      document.querySelector('#spell-squid-host').shadowRoot.querySelector('.row').click();
    });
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
    await page.locator('.mark[title="wonderfull"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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
    await page.locator('.mark[title="Repeated word: is"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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
    await page.locator('.mark[title="color"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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

    await page.locator('.mark[title="Squidleigh"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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
    await page.locator('.mark[title="color"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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
    await page.locator('.mark[title="Wrong word? Its → It\'s"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
    const card = await cardState(page);
    assert.equal(card.label, 'Wrong word?');
    assert.equal(card.word, 'Its');
    assert.deepEqual(card.rows, ["It's"]);
    assert.deepEqual(card.actions, ['Add to dictionary', 'Ignore']);
    // Picking the correction rewrites the word and fires an input event.
    await page.evaluate(() => {
      window.__inputEvents.length = 0;
      document.querySelector('#spell-squid-host').shadowRoot.querySelector('.row').click();
    });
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
    await page.locator('.mark[title="Capitalise: World"]').first().click();
    await page.waitForFunction(() => !document.querySelector('#spell-squid-host').shadowRoot.querySelector('.card').hidden);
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
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${results.join('\n')}\n`);
console.log(failures === 0
  ? `all ${results.length} e2e checks passed`
  : `${failures} of ${results.length} e2e checks failed`);
process.exit(failures === 0 ? 0 : 1);