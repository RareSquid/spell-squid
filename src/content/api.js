/* Firefox gives us `browser`; Chromium-style `chrome` is the fallback so the
 * same bundle can be exercised in the E2E harness and in Chromium builds. */
export const api = globalThis.browser?.runtime?.id ? globalThis.browser : globalThis.chrome;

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

/** Load dictionary + supplement + variant table and build a checker. */
export async function loadChecker(personal = []) {
  const { SpellSquid } = await import('../core/checker.js');
  const read = async (path) => {
    const url = api.runtime.getURL(path);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.text();
  };
  const [aff, dic, supplement, variants] = await Promise.all([
    read('dict/en_AU.aff'),
    read('dict/en_AU.dic'),
    read('dict/supplement.txt'),
    read('dict/au-variants.txt'),
  ]);
  const checker = SpellSquid.fromText({ aff, dic, supplement, variants, personal });
  checker.dictionarySize = Number(dic.slice(0, dic.indexOf('\n'))) || 0;
  return checker;
}