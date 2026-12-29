/* Settings and storage, shared by the content script and the popup. Everything
 * lives in storage.local; nothing is synced. */

/* Firefox gives us `browser`; the `chrome` fallback lets the same bundle run in
 * a Chromium build. */
export const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;

const DEFAULTS = {
  enabled: true,
  suppressNative: true,
  personal: [],
  diagnostics: false,
};

const MAX_PERSONAL_WORD = 64;

/** Storage is only as trustworthy as whatever last wrote it. */
function normalise(raw) {
  return {
    enabled: raw.enabled !== false,
    suppressNative: raw.suppressNative !== false,
    personal: Array.isArray(raw.personal) ? raw.personal.filter((word) => typeof word === 'string') : [],
    diagnostics: raw.diagnostics === true,
  };
}

/** @returns {Promise<typeof DEFAULTS>} defaults when storage cannot be read */
export async function loadSettings() {
  try {
    return normalise(await api.storage.local.get(DEFAULTS));
  } catch {
    return normalise({});
  }
}

/** The settings after a storage.onChanged event, or null if none changed. */
export function settingsAfter(settings, changes, area) {
  if (area !== 'local') return null;
  const changed = Object.keys(DEFAULTS).filter((key) => key in changes);
  if (!changed.length) return null;
  const next = { ...settings };
  for (const key of changed) next[key] = changes[key].newValue;
  return normalise(next);
}

/**
 * Add words to the stored personal dictionary. Reads first: a page restored
 * from the back/forward cache holds an old list, and writing that back would
 * lose words added elsewhere.
 * @param {string} text one or more words separated by whitespace
 */
export async function rememberWords(text) {
  const { personal } = await loadSettings();
  const known = new Set(personal.map((word) => word.toLowerCase()));
  const added = text.split(/\s+/)
    .filter((word) => word && word.length <= MAX_PERSONAL_WORD && !known.has(word.toLowerCase()));
  if (added.length) await api.storage.local.set({ personal: [...personal, ...new Set(added)] });
}

export async function forgetWord(word) {
  const { personal } = await loadSettings();
  await api.storage.local.set({ personal: personal.filter((entry) => entry !== word) });
}

/** What the popup's footer shows: the last check, and the last boot failure. */
export function loadStatus() {
  return api.storage.local.get({ stats: null, lastError: null });
}
