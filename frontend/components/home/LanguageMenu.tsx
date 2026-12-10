'use client';

import { Languages } from 'lucide-react';
import type { UiLanguage } from '@/lib/i18n';
import { uiText } from '@/lib/i18n';

// Speech-to-text stays in automatic language-detection mode.
// The account's saved UI language controls all assistant replies and UI copy.
export default function LanguageMenu({ uiLanguage }: { uiLanguage: UiLanguage }) {
  return (
    <div
      className="voice-language language-menu"
      role="status"
      aria-label={uiText(uiLanguage, 'Speech input language')}
      title={uiText(uiLanguage, 'Speech input language')}
    >
      <Languages size={13} aria-hidden="true" />
      <span>{uiText(uiLanguage, 'Auto-detect')}</span>
    </div>
  );
}
