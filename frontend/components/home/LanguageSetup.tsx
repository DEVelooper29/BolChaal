'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, AudioLines, Check, Info, LoaderCircle, Mic, Square, X } from 'lucide-react';
import type { UiLanguage } from '@/lib/i18n';
import { uiMessage, uiText } from '@/lib/i18n';
import type { LanguageOption } from '@/lib/languages';
import { matchSpokenLanguage, selectableLanguages } from '@/lib/languageSelection';
import styles from './LanguageSetup.module.css';

export default function LanguageSetup({ open, onSelect, catalogue, initialLanguage, onClose }: {
  open: boolean;
  onSelect: (language: UiLanguage) => Promise<void>;
  catalogue?: LanguageOption[];
  initialLanguage?: UiLanguage | null;
  onClose?: () => void;
}) {
  const [selected, setSelected] = useState<UiLanguage | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [mounted, setMounted] = useState(false);
  const [voice, setVoice] = useState<'idle'|'starting'|'recording'|'processing'>('idle');
  const firstOption = useRef<HTMLButtonElement>(null);
  const options = useRef(new Map<UiLanguage, HTMLButtonElement>());
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const request = useRef<AbortController | null>(null);
  const languages = selectableLanguages(catalogue);
  const text = (value: string) => uiText(selected ?? initialLanguage ?? 'English', value);

  const release = () => {
    generation.current += 1;
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = null;
    request.current?.abort();
    request.current = null;
    if (recorder.current && recorder.current.state !== 'inactive') {
      recorder.current.onstop = null;
      recorder.current.stop();
    }
    recorder.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
  };

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!open || !mounted) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    setSelected(initialLanguage ?? null);
    setError(''); setSaving(false); setVoice('idle');
    firstOption.current?.focus();
    return () => { release(); previouslyFocused?.focus(); };
  }, [open, mounted, initialLanguage]);

  const select = (language: UiLanguage) => {
    release(); setVoice('idle'); setSelected(language); setError('');
  };
  const startVoice = async () => {
    if (voice !== 'idle' || saving) return;
    const id = ++generation.current;
    setVoice('starting'); setError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Microphone unavailable');
      const media = await navigator.mediaDevices.getUserMedia({audio:true});
      if (generation.current !== id) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      const rec = new MediaRecorder(media, mime ? {mimeType:mime} : undefined);
      recorder.current = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      rec.onerror = () => { if (generation.current !== id) return; release(); setVoice('idle'); setError('Could not record audio. Please select a language below.'); };
      rec.onstop = async () => {
        if (generation.current !== id) { media.getTracks().forEach(track => track.stop()); return; }
        if (timeout.current) clearTimeout(timeout.current);
        timeout.current = null;
        media.getTracks().forEach(track => track.stop());
        stream.current = null; recorder.current = null;
        if (generation.current !== id) return;
        setVoice('processing');
        try {
          const audio = new Blob(chunks, {type:rec.mimeType || 'audio/webm'});
          const extension = audio.type.includes('mp4') ? 'mp4' : audio.type.includes('ogg') ? 'ogg' : 'webm';
          const form = new FormData(); form.append('audio', audio, 'language.' + extension); form.append('language', 'auto');
          const controller = new AbortController(); request.current = controller;
          timeout.current = setTimeout(() => controller.abort(), 20000);
          const response = await fetch('/api/transcribe', {method:'POST', body:form, signal:controller.signal});
          const data = await response.json();
          if (!response.ok) throw new Error('Transcription unavailable');
          if (generation.current !== id) return;
          const match = matchSpokenLanguage(String(data.text ?? ''), languages.map(item => item.value));
          if (!match) { setError('I could not identify one supported language. Please try again or select below.'); return; }
          setSelected(match); setError('');
          options.current.get(match)?.scrollIntoView?.({block:'nearest'});
        } catch {
          if (generation.current === id) setError('Voice selection is unavailable. Please select a language below.');
        } finally {
          if (generation.current === id) {
            if (timeout.current) clearTimeout(timeout.current);
            timeout.current = null; request.current = null; setVoice('idle');
          }
        }
      };
      rec.start(); setVoice('recording');
      timeout.current = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, 8000);
    } catch {
      if (generation.current === id) { release(); setVoice('idle'); setError('Allow microphone access or select a language below.'); }
    }
  };
  const continueSetup = async () => {
    if (!selected || saving || voice !== 'idle') return;
    setSaving(true); setError('');
    try { await onSelect(selected); }
    catch (cause) { setError(uiMessage(selected, cause instanceof Error ? cause.message : 'We could not save your language. Please try again.')); }
    finally { setSaving(false); }
  };

  if (!open || !mounted) return null;
  const selectedIndex = languages.findIndex(item => item.value === selected);
  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="language-setup-title"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) onClose?.(); }
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <section className={styles.panel}>
        <svg className={styles.contours} viewBox="0 0 600 700" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({length:7},(_,i)=><g key={i} fill="none" stroke="#95bb94" strokeWidth="1"><path d={'M-10 '+(25+i*16)+' Q65 '+(70+i*10)+' 94 '+(20+i*12)+' T230 -20'}/><path d={'M610 '+(20+i*20)+' Q530 '+(75+i*12)+' 530 '+(160+i*13)+' T610 '+(270+i*12)}/></g>)}
        </svg>
        {/* Decorative landmark landscape, independent of the scrollable list. */}
        <svg className={styles.landscape} viewBox="0 0 600 156" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
          <path d="M0 99 Q68 75 144 104 T313 112 T474 88 T600 95 V156 H0Z" fill="#c4d7b8"/>
          <g fill="#91b18a">
            {/* Broad Bengaluru-style rain tree canopy and branching trunk. */}
            <path d="M0 44 Q7 30 24 33 Q29 17 47 24 Q60 10 75 23 Q92 18 101 32 Q120 29 124 43 Q135 47 125 54 Q110 60 90 54 Q76 62 60 55 Q42 63 25 55 Q9 60 0 53Z"/>
            <path d="M56 103 L58 65 L39 47 L43 45 L64 63 L80 44 L85 47 L67 70 L68 103Z"/>
            <path d="M19 88 Q11 76 17 68 Q23 57 30 67 Q39 69 34 82 L30 88 V103 H26 V88Z" opacity=".75"/>
            <path d="M109 90 Q99 83 105 75 Q104 67 113 67 Q122 59 128 71 Q139 74 131 84 L122 90 V107 H118 V90Z" opacity=".75"/>
          </g>
          {/* Domed civic landmark inspired by Bengaluru architecture. */}
          <g fill="#88a782">
            <path d="M486 109 V68 H600 V109Z"/>
            <path d="M478 68 H600 V74 H478Z"/>
            <path d="M519 109 V55 H568 V109Z"/>
            <path d="M514 55 H573 V61 H514Z"/>
            <path d="M523 49 C523 33 536 29 543 19 C550 29 563 33 563 49Z"/>
            <path d="M520 49 H566 V55 H520Z"/>
            <path d="M541 14 H545 V24 H541Z M543 7 L546 15 H540Z"/>
            <path d="M485 65 V52 H510 V65Z M483 52 Q497 31 512 52Z M496 35 H499 V42 H496Z"/>
            <path d="M574 65 V52 H599 V65Z M572 52 Q586 31 601 52Z M585 35 H588 V42 H585Z"/>
            <path d="M470 109 H600 V114 H470Z"/>
          </g>
          <g fill="#e5eddd">
            {[491,505,580,594].map(x=><path key={x} d={'M'+x+' 88 v-7 a4 4 0 0 1 8 0 v7Z'}/>)}
            {[528,539,550].map(x=><path key={x} d={'M'+x+' 103 v-16 a4 4 0 0 1 8 0 v16Z'}/>)}
            <path d="M539 76 V69 A4 4 0 0 1 547 69 V76Z"/>
          </g>
          <path d="M0 118 Q83 95 167 118 T342 124 T510 104 T600 109 V156 H0Z" fill="#b3cba8"/>
          <path d="M0 140 Q124 112 261 140 T480 127 T600 135 V156 H0Z" fill="#dbe7d0"/>
        </svg>
        {onClose && <button type="button" className={styles.cancel} aria-label={text('Close')} disabled={saving} onClick={onClose}><X size={17}/></button>}
        <div className={styles.brand}><span className={styles.brandIcon}><AudioLines size={26}/></span><div><strong>BolChaal.</strong><small>{text('Speak your way there')}</small></div></div>
        <div className={styles.heading}><h1 id="language-setup-title">{text('Choose your language')}</h1><p>{text('Your journey, your language.')}</p></div>
        <div className={styles.voice}>
          <div className={styles.wave}>
            <svg className={styles.waveform} viewBox="0 0 65 40" aria-hidden="true">
              {[8,15,36,20,30,17,9].map((height,i)=><rect key={i} x={7+i*8} y={(40-height)/2} width="3" height={height} rx="1.5" fill="#79ac89"/>)}
            </svg>
            <button className={styles.mic} type="button" aria-label={text(voice==='recording'?'Stop recording':'Speak to choose your language')} aria-pressed={voice==='recording'} data-recording={voice==='recording'} disabled={saving || voice==='starting' || voice==='processing'} onClick={()=>voice==='recording'?recorder.current?.stop():void startVoice()}>{voice==='processing'||voice==='starting'?<LoaderCircle size={23} className="animate-spin"/>:voice==='recording'?<Square size={21}/>:<Mic size={25}/>}</button>
            <svg className={styles.waveform} viewBox="0 0 65 40" aria-hidden="true">
              {[9,17,30,20,36,15,8].map((height,i)=><rect key={i} x={7+i*8} y={(40-height)/2} width="3" height={height} rx="1.5" fill="#79ac89"/>)}
            </svg>
          </div>
          <strong aria-live="polite">{text(voice==='recording'?'Listening · tap to stop':voice==='processing'?'Understanding your voice…':voice==='starting'?'Starting microphone…':'Speak to choose your language')}</strong>
          <small>{text('Try saying “English” or “हिन्दी में बात करो”')}</small>
        </div>
        <div className={styles.divider}>{text('or select from the list')}</div>
        <div className={styles.list} role="group" aria-label={text('Choose your language')}>
          {languages.map((item,index)=><div key={item.value} className={styles.row} data-selected={selected===item.value} data-passed={selectedIndex>=index}>
            <span className={styles.pin} aria-hidden="true"/>
            <button ref={element=>{ if(element) options.current.set(item.value,element);else options.current.delete(item.value);if(index===0) firstOption.current=element; }} type="button" className={styles.option} aria-pressed={selected===item.value} disabled={saving} onClick={()=>select(item.value)}>
              <span className={styles.symbol} aria-hidden="true">{item.value==='English'?'Aa':item.nativeName.slice(0,1)==='ह'?'अ':item.nativeName.slice(0,1)}</span>
              <span className={styles.name} lang={item.code}>{item.nativeName}</span>
              <span className={styles.check} aria-hidden="true">{selected===item.value&&<Check size={15}/>}</span>
            </button>
          </div>)}
        </div>
        {error&&<p className={styles.error} role="alert">{uiMessage(selected ?? initialLanguage ?? 'English',error)}</p>}
        <div className={styles.footer}>
          <button type="button" className={styles.continue} disabled={!selected||saving||voice!=='idle'} onClick={()=>void continueSetup()}>{saving?text('Saving your preference…'):text('Continue')}<ArrowRight size={18}/></button>
          <p className={styles.note}><Info size={14}/>{text('You can change your language anytime.')}</p>
        </div>
      </section>
    </div>, document.body
  );
}
