/* Toolbar popup: settings and the personal dictionary. It only reads and
 * writes storage — every content script picks the changes up through
 * storage.onChanged, so the popup never needs the tabs permission. */

const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;

const DEFAULTS = { enabled: true, suppressNative: true, personal: [] };

const $ = (id) => document.getElementById(id);

async function load() {
  try {
    return { ...DEFAULTS, ...(await api.storage.local.get(DEFAULTS)) };
  } catch {
    return { ...DEFAULTS };
  }
}

function renderWords(words) {
  const list = $('words');
  list.textContent = '';
  $('count').textContent = words.length ? String(words.length) : '';
  for (const word of [...words].sort((a, b) => a.localeCompare(b))) {
    const row = document.createElement('div');
    row.className = 'word';
    const label = document.createElement('span');
    label.textContent = word;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = `Remove ${word}`;
    remove.setAttribute('aria-label', `Remove ${word}`);
    remove.addEventListener('click', () => saveWords(words.filter((w) => w !== word)));
    row.append(label, remove);
    list.appendChild(row);
  }
}

async function saveWords(words) {
  await api.storage.local.set({ personal: words });
  renderWords(words);
}

function renderStatus(stats) {
  const status = $('status');
  if (!stats?.at) {
    status.textContent = 'No page checked yet. Open Gmail and start typing.';
    return;
  }
  const when = new Date(stats.at);
  const stamp = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const issues = stats.issues === 1 ? '1 issue' : `${stats.issues} issues`;
  status.textContent = `${stats.host || 'this page'} · ${issues} in ${stats.words} words · ${stamp}`;
}

function renderError(error) {
  if (!error?.message) return;
  const status = $('status');
  status.textContent = `Error: ${error.message}`;
  status.classList.add('is-error');
}

async function main() {
  const settings = await load();

  $('version').textContent = api.runtime.getManifest().version;
  $('enabled').checked = settings.enabled !== false;
  $('suppress').checked = settings.suppressNative !== false;
  renderWords(Array.isArray(settings.personal) ? settings.personal : []);
  renderStatus(settings.stats);
  renderError(settings.lastError);

  $('enabled').addEventListener('change', (event) => {
    api.storage.local.set({ enabled: event.target.checked });
  });
  $('suppress').addEventListener('change', (event) => {
    api.storage.local.set({ suppressNative: event.target.checked });
  });

  $('add').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('new-word');
    const word = input.value.trim();
    if (!word) return;
    const current = await load();
    const words = Array.isArray(current.personal) ? current.personal : [];
    if (!words.some((w) => w.toLowerCase() === word.toLowerCase())) {
      await saveWords([...words, word]);
    }
    input.value = '';
    input.focus();
  });

  api.storage.onChanged.addListener((changes, area) => {
    if (area && area !== 'local') return;
    if (changes.personal) {
      renderWords(Array.isArray(changes.personal.newValue) ? changes.personal.newValue : []);
    }
    if (changes.stats) renderStatus(changes.stats.newValue);
    if (changes.enabled) $('enabled').checked = changes.enabled.newValue !== false;
    if (changes.suppressNative) $('suppress').checked = changes.suppressNative.newValue !== false;
    if (changes.lastError) renderError(changes.lastError.newValue);
  });
}

main();