// Deterministic arrival speech for the currently enabled languages. No agent
// request is required; English is the fallback for an unknown language.
import type { UiLanguage } from '@/lib/i18n';

export function arrivalMessage(language: UiLanguage): { text: string; language: UiLanguage } {
  if (language === 'Hindi') return { text: 'आप अपनी मंज़िल पर पहुँच गए हैं।', language: 'Hindi' };
  return { text: 'Destination reached. You have arrived at your destination.', language: 'English' };
}
