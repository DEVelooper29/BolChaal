// Deterministic arrival speech for the currently enabled languages. No agent
// request is required; English is the fallback for an unknown language.
export function arrivalMessage(language: string): { text: string; language: string } {
  if (language === 'Hindi') return { text: 'आप अपनी मंज़िल पर पहुँच गए हैं।', language: 'Hindi' };
  if (language === 'Kannada') return { text: 'ನೀವು ನಿಮ್ಮ ಗಮ್ಯಸ್ಥಾನವನ್ನು ತಲುಪಿದ್ದೀರಿ.', language: 'Kannada' };
  return { text: 'Destination reached. You have arrived at your destination.', language: 'English' };
}
