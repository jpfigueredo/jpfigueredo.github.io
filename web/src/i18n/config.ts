import i18n, { type InitOptions } from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import enTranslations from './locales/en.json';
import ptTranslations from './locales/pt.json';

// Exported for the tests, which init a fresh instance with these options.
export const options: InitOptions = {
  resources: {
    en: { translation: enTranslations as unknown as Record<string, unknown> },
    pt: { translation: ptTranslations as unknown as Record<string, unknown> },
  },
  // No `lng`: with it set, i18next skips the detector below and the saved
  // choice is ignored (and overwritten) on every load. With nothing saved, or
  // a value the site does not support, fallbackLng makes English the default.
  fallbackLng: 'en',
  defaultNS: 'translation',
  interpolation: { escapeValue: false },
  detection: {
    // Only detect from localStorage (user's explicit choice)
    // Don't auto-detect from browser to force English as default
    order: ['localStorage'],
    caches: ['localStorage'],
    lookupLocalStorage: 'i18nextLng',
    // Convert pt-BR, pt-PT, etc. to just 'pt'
    convertDetectedLanguage: (lng: string) => {
      if (lng.startsWith('pt')) return 'pt';
      if (lng.startsWith('en')) return 'en';
      return 'en'; // Default to English for any other language
    },
  },
  supportedLngs: ['en', 'pt'],
};

i18n.use(LanguageDetector).use(initReactI18next).init(options);

export default i18n;

