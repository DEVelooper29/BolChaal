export type LanguageCapability = 'available' | 'planned' | 'device-dependent' | 'unverified';

export type LanguageOption = {
  value: string;
  code: string;
  nativeName: string;
  locale: string;
  script: string;
  sttCode: string | null;
  enabled: boolean;
  capabilities: {
    speechToText: LanguageCapability;
    intentUnderstanding: LanguageCapability;
    navigationText: LanguageCapability;
    textToSpeech: LanguageCapability;
  };
};

// Used immediately on first render and when the language catalogue endpoint is
// temporarily unavailable. The backend catalogue is the runtime source of truth.
export const FALLBACK_LANGUAGES: LanguageOption[] = [
  {
    value: 'English', code: 'en', nativeName: 'English', locale: 'en-IN',
    script: 'Latn', sttCode: 'en', enabled: true,
    capabilities: { speechToText: 'available', intentUnderstanding: 'available', navigationText: 'available', textToSpeech: 'device-dependent' },
  },
  {
    value: 'Hindi', code: 'hi', nativeName: 'हिन्दी', locale: 'hi-IN',
    script: 'Deva', sttCode: 'hi', enabled: true,
    capabilities: { speechToText: 'available', intentUnderstanding: 'available', navigationText: 'available', textToSpeech: 'device-dependent' },
  },
  {
    value: 'Kannada', code: 'kn', nativeName: 'ಕನ್ನಡ', locale: 'kn-IN',
    script: 'Knda', sttCode: 'kn', enabled: true,
    capabilities: { speechToText: 'available', intentUnderstanding: 'available', navigationText: 'available', textToSpeech: 'device-dependent' },
  },
  {
    value: 'Gujarati', code: 'gu', nativeName: 'ગુજરાતી', locale: 'gu-IN',
    script: 'Gujr', sttCode: 'gu', enabled: true,
    capabilities: { speechToText: 'available', intentUnderstanding: 'available', navigationText: 'available', textToSpeech: 'device-dependent' },
  },
];
