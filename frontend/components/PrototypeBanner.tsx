'use client';

import { useState } from 'react';
import { FlaskConical, MapPin, Pause, Play } from 'lucide-react';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

const coverage = 'Prototype notice: Landmark data is currently limited to a 10 km radius around Siddapura, Bengaluru, Karnataka.';

export default function PrototypeBanner() {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const localizedCoverage = uiText(lang, coverage); 
  const [paused, setPaused] = useState(false);
  return <aside className="prototype-banner" aria-label={uiText(lang, "Prototype coverage notice")} data-paused={paused}>
    <div className="prototype-badge"><FlaskConical size={13} aria-hidden="true"/><span>{uiText(lang, "Prototype")}</span></div>
    <div className="prototype-banner-window">
      <span className="sr-only">{localizedCoverage}</span>
      <div className="prototype-banner-track" aria-hidden="true">
        {Array.from({ length: 8 }, (_, copy) => copy).map(copy => <div className="prototype-banner-repeat" key={copy}><MapPin size={13}/><span>{localizedCoverage}</span><span className="prototype-banner-dot"/></div>)}
      </div>
    </div>
    <button className="prototype-banner-toggle" type="button" onClick={() => setPaused(value => !value)} aria-label={uiText(lang, paused ? 'Resume scrolling notice' : 'Pause scrolling notice')} title={uiText(lang, paused ? 'Resume scrolling' : 'Pause scrolling')}>
      {paused ? <Play size={12} aria-hidden="true"/> : <Pause size={12} aria-hidden="true"/>}
    </button>
  </aside>;
}
