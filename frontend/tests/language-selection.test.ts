import { describe, expect, it } from 'vitest';
import { matchSpokenLanguage, selectableLanguages } from '@/lib/languageSelection';
import { FALLBACK_LANGUAGES } from '@/lib/languages';

describe('voice language selection', () => {
  it.each([['English','English'],['Speak in English','English'],['अंग्रेज़ी में बात करो','English'],['हिन्दी में बात करो','Hindi'],['Hindi mein baat karo','Hindi']])('matches %s', (phrase, expected) => {
    expect(matchSpokenLanguage(phrase, ['English','Hindi'])).toBe(expected);
  });
  it.each(['English or Hindi','not English','हिन्दी नहीं','hello','Kannada'])('rejects ambiguous or unsupported %s', phrase => {
    expect(matchSpokenLanguage(phrase, ['English','Hindi'])).toBeNull();
  });
  it('does not select languages without UI support', () => {
    expect(selectableLanguages([...FALLBACK_LANGUAGES,{...FALLBACK_LANGUAGES[0],value:'Kannada'}]).map(item=>item.value)).toEqual(['English','Hindi']);
    expect(matchSpokenLanguage('Hindi',['English'])).toBeNull();
  });
});
