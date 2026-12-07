/**
 * Find a browser speech voice for the requested locale without silently
 * substituting a voice in another language.
 */
export function findSpeechVoice<T extends { lang: string }>(
  voices: readonly T[],
  locale: string,
): T | null {
  const normalizedLocale = locale.toLowerCase().replace(/_/g, "-");
  const languageCode = normalizedLocale.split("-")[0];
  return (
    voices.find(voice => voice.lang.toLowerCase().replace(/_/g, "-") === normalizedLocale) ??
    voices.find(voice => voice.lang.toLowerCase().replace(/_/g, "-").split("-")[0] === languageCode) ??
    null
  );
}
