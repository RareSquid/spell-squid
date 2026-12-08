/* Firefox gives us `browser`; Chromium-style `chrome` is the fallback so the
 * same bundle can be exercised in the E2E harness and in Chromium builds. */
export const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;

import aff from '../../dict/en_AU.aff';
import dic from '../../dict/en_AU.dic';
import supplement from '../../dict/supplement.txt';
import variants from '../../dict/au-variants.txt';
import { SpellSquid } from '../core/checker.js';

export const DEFAULTS = {
  enabled: true,
  suppressNative: true,
  personal: [],
};

export async function loadSettings() {
  try {
    const stored = await api.storage.local.get(DEFAULTS);
    return { ...DEFAULTS, ...stored };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveStats(stats) {
  try {
    await api.storage.local.set({ stats });
  } catch {
    /* storage is best-effort: never break typing over it */
  }
}

export async function saveError(error) {
  try {
    await api.storage.local.set({
      lastError: { message: String(error?.message ?? error), at: Date.now() },
    });
  } catch {
    /* nothing else to do: the console line still fires */
  }
}

/**
 * Build the checker.
 *
 * The dictionary is imported as text and bundled by esbuild, so there is no
 * runtime `fetch` at all. That matters on a host page like Gmail: an extension
 * URL fetched from a content script is one more thing a strict page CSP or a
 * changed web_accessible_resources entry can break, and a bundled string cannot
 * fail at runtime.
 */
export async function loadChecker(personal = []) {
  const checker = SpellSquid.fromText({ aff, dic, supplement, variants, personal });
  checker.dictionarySize = Number(dic.slice(0, dic.indexOf('\n'))) || 0;
  return checker;
}