import i18next, { type i18n, type TFunction } from 'i18next';
import en from './locales/en';
import zh from './locales/zh';

export type { Locale } from './types';

import { SUPPORTED_LANGUAGES, type Language } from './languages';

export { SUPPORTED_LANGUAGES, modelLanguageName, type Language } from './languages';

/** A message the server can refuse a request with (`errors.<key>`). */
export type ErrorKey = keyof typeof en.errors;

/** The built-in looks that carry a description of their own (`starter.lookDescription.<id>`); the type is the key set, so a new one needs its words in both languages before it compiles into a lookup. */
export type LookDescriptionId = keyof typeof en.starter.lookDescription;

export function hasLookDescription(id: string): id is LookDescriptionId {
  return Object.prototype.hasOwnProperty.call(en.starter.lookDescription, id);
}

export const DEFAULT_LANGUAGE: Language = 'en';

const CODES: readonly Language[] = SUPPORTED_LANGUAGES.map((l) => l.code);

export const resources = {
  en: { translation: en },
  zh: { translation: zh },
} as const;

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    // `composer`: the request bar's core reads its own namespace (@tingly/composer, synced from Tingly
    // Box with its own locale files); the editor registers it next to this bundle
    resources: { translation: typeof en; composer: Record<string, string> };
  }
}

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (CODES as readonly string[]).includes(value);
}

/**
 * Any language tag (`zh-CN`, `zh-Hans-TW`, `en_GB`, `ZH`) as one we ship, or null. Callers that
 * need an answer fall back to DEFAULT_LANGUAGE, so an unknown tag reads English rather than
 * whichever branch happened to be the else-case.
 */
export function matchLanguage(tag: string | null | undefined): Language | null {
  if (!tag) return null;
  const t = tag.trim().toLowerCase().replace('_', '-');
  return CODES.find((code) => t === code || t.startsWith(`${code}-`)) ?? null;
}

/** The first of a list of tags (an Accept-Language header, navigator.languages) that we ship. */
export function pickLanguage(tags: readonly (string | null | undefined)[]): Language | null {
  for (const tag of tags) {
    const hit = matchLanguage(tag?.split(';')[0]);
    if (hit) return hit;
  }
  return null;
}


/** The options every instance shares, the editor's React one included. */
export const I18N_OPTIONS = {
  resources,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: CODES as Language[],
  defaultNS: 'translation',
  // React and the HTML writers escape what they print themselves
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
} as const;

const instances = new Map<Language, i18n>();

/**
 * A translator for one language, for code outside React: the server answering a request, the
 * importer writing its report into a canvas, a new project's starter copy.
 */
export function translator(lang: Language = DEFAULT_LANGUAGE): TFunction {
  let inst = instances.get(lang);
  if (!inst) {
    inst = i18next.createInstance();
    void inst.init({ ...I18N_OPTIONS, lng: lang });
    instances.set(lang, inst);
  }
  return inst.t;
}

export type { TFunction };
