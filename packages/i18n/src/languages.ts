// The language list on its own, with nothing else of the package: the Go backend's Goja bundle
// (go/script/core-entry.ts) reads the model's name of a language without the locale bundles.

/**
 * The languages the editor ships, and the one place that lists them: the language menu, the
 * browser and host detection, the server and the importer all read this list. Adding a language
 * is a row here plus a `locales/<code>/` folder typed `Locale<typeof en>`.
 *
 * The same library, key style (nested keys, `{{name}}` placeholders, `_one` / `_other` plurals)
 * and default language as Tingly Box's console, so a host passing its language through gets the
 * same answer. See .design/i18n.md.
 */
export const SUPPORTED_LANGUAGES = [
  // `label` is the language's own name: it is what a person looks for in a list of languages
  { code: 'en', label: 'English', model: 'English' },
  { code: 'zh', label: '中文', model: 'Simplified Chinese' },
] as const;

export type Language = (typeof SUPPORTED_LANGUAGES)[number]['code'];

/** The language's name as a model reads it in a prompt ("reply in Simplified Chinese"). */
export function modelLanguageName(lang: Language): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === lang)?.model ?? 'English';
}
