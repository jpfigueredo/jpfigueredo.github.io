import i18next from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { options } from './config';

const KEY = 'i18nextLng';

// A fresh instance per test, wired like the site's: the module's own instance
// is initialized once, at import, and could not be loaded again here.
async function startWithSaved(saved: string | null) {
  if (saved !== null) localStorage.setItem(KEY, saved);
  const instance = i18next.createInstance();
  await instance.use(LanguageDetector).init(options);
  return instance;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('language on load', () => {
  it('starts in English when no choice is saved, and saves it', async () => {
    const i18n = await startWithSaved(null);
    expect(i18n.language).toBe('en');
    expect(i18n.t('header.contact')).toBe('Contact');
    expect(localStorage.getItem(KEY)).toBe('en');
  });

  it('starts in Portuguese when Portuguese was saved', async () => {
    const i18n = await startWithSaved('pt');
    expect(i18n.language).toBe('pt');
    expect(i18n.t('header.contact')).toBe('Contato');
    expect(localStorage.getItem(KEY)).toBe('pt');
  });

  it('starts in English when English was saved', async () => {
    const i18n = await startWithSaved('en');
    expect(i18n.language).toBe('en');
  });

  it.each(['pt-BR', 'pt-PT'])('reads a saved regional %s as Portuguese and saves pt', async (saved) => {
    const i18n = await startWithSaved(saved);
    expect(i18n.language).toBe('pt');
    expect(localStorage.getItem(KEY)).toBe('pt');
  });

  it.each(['en-GB', 'en-US'])('reads a saved regional %s as English and saves en', async (saved) => {
    const i18n = await startWithSaved(saved);
    expect(i18n.language).toBe('en');
    expect(localStorage.getItem(KEY)).toBe('en');
  });

  // An unsupported, empty or malformed value falls back to English and is
  // replaced by "en", so it does not linger in the browser.
  // "cimode" and "dev" are special codes of i18next (keys instead of text,
  // the development language): a saved one must not switch the site to them.
  it.each(['fr', '', 'garbage', '<script>alert(1)</script>', 'PT', 'cimode', 'dev'])(
    'falls back to English for the saved value %j and saves en',
    async (saved) => {
      const i18n = await startWithSaved(saved);
      expect(i18n.language).toBe('en');
      expect(localStorage.getItem(KEY)).toBe('en');
    },
  );

  // Decision kept from the original config: the browser language is not
  // consulted, only an explicit choice saved on the site.
  it('ignores the browser language when no choice is saved', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('pt-BR');
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR', 'pt']);
    const i18n = await startWithSaved(null);
    expect(i18n.language).toBe('en');
  });
});

describe('switching the language', () => {
  it('saves the new language, so the next load starts in it', async () => {
    const first = await startWithSaved(null);
    await first.changeLanguage('pt');
    expect(localStorage.getItem(KEY)).toBe('pt');

    const next = await startWithSaved(null);
    expect(next.language).toBe('pt');

    await next.changeLanguage('en');
    expect(localStorage.getItem(KEY)).toBe('en');
  });
});
