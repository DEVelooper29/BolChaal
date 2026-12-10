import type { UiLanguage } from '@/lib/i18n';

// Known spellings are curated because automatic transliteration can distort local names.
// Unknown names are left intact rather than guessed.
const KNOWN_HINDI_NAMES: Record<string, string> = {
  'siddapura': 'सिद्धापुरा',
  'siddhapura': 'सिद्धापुरा',
  'siddapura bus stop': 'सिद्धापुरा बस स्टॉप',
  'siddhapura bus stop': 'सिद्धापुरा बस स्टॉप',
  'hope farm': 'होप फार्म',
  'itpl': 'आईटीपीएल',
  'brookefield': 'ब्रुकफील्ड',
  'varthur': 'वरथुर',
  'varthur main road': 'वरथुर मेन रोड',
  'marathahalli': 'मराठहल्ली',
  'marathalli': 'मराठहल्ली',
  'cubbon park': 'कब्बन पार्क',
  'whitefield': 'व्हाइटफ़ील्ड',
  'lake mist apartments': 'लेक मिस्ट अपार्टमेंट्स',
  'city medical store': 'सिटी मेडिकल स्टोर',
  'ambur dum biryani': 'अंबूर दम बिरयानी',
};

export function hindiPlaceName(name: string, language: UiLanguage = 'Hindi'): string {
  if (language !== 'Hindi') return name;
  const normalized = name.trim().replace(/\\s+/g, ' ').toLocaleLowerCase('en-IN');
  return KNOWN_HINDI_NAMES[normalized] ?? name;
}
