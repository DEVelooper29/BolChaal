'use client';
import { ChevronDown, Languages } from 'lucide-react';
import type { UiLanguage } from '@/lib/i18n';
import { uiText } from '@/lib/i18n';

export default function LanguageMenu({ uiLanguage, detectedLanguage, inputLanguage = 'auto', onInputLanguageChange, onOpen, disabled }: {
  uiLanguage: UiLanguage; detectedLanguage?: string | null; inputLanguage?: 'auto'|'en'|'hi'|'kn';
  onInputLanguageChange?: (value: 'auto'|'en'|'hi'|'kn') => void; onOpen?: () => void; disabled?: boolean;
}) {
  const text = (value: string) => uiText(uiLanguage, value);
  const detected = detectedLanguage === 'kn' || detectedLanguage?.toLowerCase() === 'kannada' ? 'ಕನ್ನಡ' : detectedLanguage === 'hi' || detectedLanguage?.toLowerCase() === 'hindi' ? 'हिन्दी' : detectedLanguage === 'en' || detectedLanguage?.toLowerCase() === 'english' ? 'English' : detectedLanguage;
  return <div className="flex flex-col items-end gap-1">
    <button type="button" disabled={disabled} onClick={onOpen} className="inline-flex items-center gap-1 rounded-full bg-[#eaf1e8] px-2.5 py-1.5 text-xs font-semibold text-[#285c42]" aria-label={text('Change language')} title={text('Change language')}>
      <Languages size={13} aria-hidden="true"/><span>{text('Change language')}</span><ChevronDown size={12} aria-hidden="true"/>
    </button>
    <span className="text-[10px] text-[#285c42]">{text('Assistant language')}: {uiLanguage==='Hindi'?'हिन्दी':'English'}</span>
    <label className="flex items-center gap-1 text-[10px] text-[#64786a]"><span>{text('Microphone')}</span>
      <select disabled={disabled} aria-label={text('Speech input language')} value={inputLanguage} onChange={event=>onInputLanguageChange?.(event.target.value as 'auto'|'en'|'hi'|'kn')} className="max-w-[105px] rounded bg-transparent text-[10px] font-semibold">
        <option value="auto">{text('Auto-detect')}</option><option value="en">English</option><option value="hi">हिन्दी</option><option value="kn">ಕನ್ನಡ</option>
      </select>
    </label>
    {inputLanguage==='auto'&&detected&&<span className="text-[10px] text-[#64786a]" role="status">{text('Detected')}: {detected}</span>}
  </div>;
}
