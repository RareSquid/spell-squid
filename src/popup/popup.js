/* Toolbar popup: settings and the personal dictionary. It only reads and
 * writes storage — every content script picks the changes up through
 * storage.onChanged, so the popup never needs the tabs permission. */

import { api, forgetWord, loadSettings, loadStatus, rememberWords, settingsAfter } from '../shared/settings.js';

const $ = (id) => document.getElementById(id);

let settings;
let status;

function wordRow(word) {
  const row = document.createElement('div');
  row.className = 'word';
  const label = document.createElement('span');
  label.textContent = word;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '×';
  remove.title = `Remove ${word}`;
  remove.setAttribute('aria-label', `Remove ${word}`);
  remove.addEventListener('click', () => save(forgetWord(word)));
  row.append(label, remove);
  return row;
}

function renderSettings() {
  $('enabled').checked = settings.enabled;
  $('suppress').checked = settings.suppressNative;
  const words = [...settings.personal].sort((a, b) => a.localeCompare(b));
  $('count').textContent = words.length || '';
  $('words').replaceChildren(...words.map(wordRow));
}

function statusLine({ stats }) {
  if (!stats?.at) return 'No page checked yet. Open Gmail and start typing.';
  const time = new Date(stats.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const issues = stats.issues === 1 ? '1 issue' : `${stats.issues} issues`;
  return `${stats.host || 'this page'} · ${issues} in ${stats.words} words · ${time}`;
}

function renderStatus() {
  // A failure is news only until something has been checked since.
  const failed = status.lastError?.at > (status.stats?.at ?? 0);
  $('status').textContent = failed ? `Error: ${status.lastError.message}` : statusLine(status);
  $('status').classList.toggle('is-error', failed);
}

/** Run a storage write and say so if it fails. */
async function save(write) {
  try {
    await write;
  } catch (error) {
    $('status').textContent = `Could not save: ${error.message}`;
    $('status').classList.add('is-error');
    renderSettings();
  }
}

async function main() {
  $('version').textContent = api.runtime.getManifest().version;
  [settings, status] = await Promise.all([loadSettings(), loadStatus()]);
  renderSettings();
  renderStatus();

  $('enabled').addEventListener('change', (event) => {
    save(api.storage.local.set({ enabled: event.target.checked }));
  });
  $('suppress').addEventListener('change', (event) => {
    save(api.storage.local.set({ suppressNative: event.target.checked }));
  });
  $('add').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('new-word');
    await save(rememberWords(input.value));
    input.value = '';
    input.focus();
  });

  api.storage.onChanged.addListener((changes, area) => {
    const next = settingsAfter(settings, changes, area);
    if (next) {
      settings = next;
      renderSettings();
    }
    if (area === 'local' && (changes.stats || changes.lastError)) {
      if (changes.stats) status.stats = changes.stats.newValue;
      if (changes.lastError) status.lastError = changes.lastError.newValue;
      renderStatus();
    }
  });
}

main();
