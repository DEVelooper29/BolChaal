import type { UiLanguage } from './i18n';
import { FALLBACK_LANGUAGES, type LanguageOption } from './languages';

export function selectableLanguages(catalogue: LanguageOption[] = FALLBACK_LANGUAGES) {
  // UI translations and account persistence must support a language before it is selectable.
  return catalogue.filter((item): item is LanguageOption & { value: UiLanguage } =>
    item.enabled && (item.value === 'English' || item.value === 'Hindi'));
}

export function matchSpokenLanguage(transcript: string, available: UiLanguage[]): UiLanguage | null {
  const text = transcript.normalize('NFKC').toLowerCase().trim();
  if (/(?:\b(?:not|no|nahi|nahin|mat)\b|नहीं|नही|मत)/u.test(text)) return null;
  const matches: UiLanguage[] = [];
  if (/\b(?:english|inglish|angrezi|angrezee)\b|अंग्रेज़ी|अंग्रेजी|इंग्लिश/u.test(text)) matches.push('English');
  if (/\b(?:hindi|hindee)\b|हिन्दी|हिंदी/u.test(text)) matches.push('Hindi');
  return matches.length === 1 && available.includes(matches[0]) ? matches[0] : null;
}
