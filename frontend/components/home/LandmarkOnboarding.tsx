'use client';

import { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MapPin, ArrowRight, X, Square } from 'lucide-react';
import BolChaalArtwork from './BolChaalArtwork';
import styles from './LanguageSetup.module.css';
import { uiMessage, uiText, type UiLanguage } from '@/lib/i18n';

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type Props = {
  open: boolean;
  language: string;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  speak: (text: string, language?: string, onComplete?: () => void) => void;
  onComplete: (ids: string[]) => void;
  preview?: boolean;
  onClose?: () => void;
  stopSpeaking?: () => void;
};

const emptyNames = ['', '', ''];

const localeFor = (language: UiLanguage) => language === 'Hindi' ? 'hi-IN' : 'en-IN';

export default function LandmarkOnboarding({ open, language, request, speak, onComplete, preview = false, onClose, stopSpeaking }: Props) {
  const lang: UiLanguage = language === 'Hindi' ? 'Hindi' : 'English';
  const text = (value: string) => uiText(lang, value);
  const landmarkLabel = (index: number) => text('Landmark ' + (index + 1));
  const promptLabel = (index: number) => lang === 'Hindi'
    ? ['पहली जगह', 'दूसरी जगह', 'तीसरी जगह'][index]
    : 'Landmark ' + (index + 1);
  const [names, setNames] = useState<string[]>(emptyNames);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [promptingIndex, setPromptingIndex] = useState<number | null>(null);
  const [listeningIndex, setListeningIndex] = useState<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const generationRef = useRef(0);
  const namesRef = useRef(names);
  const speakRef = useRef(speak);
  const stopSpeakingRef = useRef(stopSpeaking);
  const languageRef = useRef(language);

  speakRef.current = speak;
  stopSpeakingRef.current = stopSpeaking;
  languageRef.current = language;

  const isCurrent = (generation: number) => activeRef.current && generationRef.current === generation;
  const cancelCapture = () => {
    generationRef.current += 1;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.stop(); } catch { /* already stopped */ }
    }
    stopSpeakingRef.current?.();
  };

  const resetIndicators = () => { setPromptingIndex(null); setListeningIndex(null); };
  const setName = (index: number, value: string) => {
    const next = namesRef.current.map((name,i)=>i===index?value:name);
    namesRef.current = next;
    setNames(next);
  };
  const stopCapture = () => { cancelCapture(); resetIndicators(); };

  const captureLandmark = (index: number, generation: number, sequential: boolean, attempt = 0, repeatPrompt = true) => {
    if (!isCurrent(generation)) return;
    setPromptingIndex(index);
    setListeningIndex(null);
    setError('');
    const startListening = () => {
      if (!isCurrent(generation)) return;
      const speechWindow = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
      if (!Recognition) {
        resetIndicators();
        setError(text('Voice recognition is unavailable. Please type the three landmark names below.'));
        return;
      }
      const recognition = new Recognition();
      recognition.lang = localeFor(languageRef.current === 'Hindi' ? 'Hindi' : 'English');
      recognition.interimResults = false;
      recognition.continuous = false;
      let received = false;
      let failed = false;
      const valid = () => isCurrent(generation) && recognitionRef.current === recognition;
      recognition.onstart = () => {
        if (!valid()) return;
        setPromptingIndex(null); setListeningIndex(index); setError('');
      };
      recognition.onresult = event => {
        if (!valid()) return;
        const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
        if (!transcript) return;
        received = true;
        setName(index, transcript);
      };
      recognition.onerror = event => {
        if (!valid()) return;
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          failed = true;
          setError(text('Microphone access is blocked. Allow it in your browser, or type the names below.'));
        } else if (event?.error === 'aborted') {
          failed = true;
        } else {
          setError(text('I did not catch that. Listening again…'));
        }
      };
      recognition.onend = () => {
        if (!valid()) return;
        recognitionRef.current = null;
        resetIndicators();
        if (failed) return;
        if (!received) {
          if (attempt < 2) {
            // Retry microphone capture without replaying the spoken prompt.
            // Repeating the prompt here makes users hear “Landmark 1” in a loop
            // whenever SpeechRecognition ends without returning a transcript.
            timerRef.current = window.setTimeout(()=>captureLandmark(index,generation,sequential,attempt+1,false),500);
          } else {
            setError(text('I could not hear Landmark ' + (index+1) + '. You can type it in the field below.'));
          }
          return;
        }
        if (sequential) {
          const next = namesRef.current.findIndex((name,i)=>i>index&&!name.trim());
          if (next !== -1) {
            timerRef.current = window.setTimeout(()=>captureLandmark(next,generation,true),350);
            return;
          }
          if (namesRef.current.every(name=>name.trim())) {
            speakRef.current(text('Thank you. I have all three landmarks.'),languageRef.current);
          }
        }
      };
      recognitionRef.current = recognition;
      try { recognition.start(); }
      catch {
        recognitionRef.current = null;
        resetIndicators();
        setError(text('The microphone could not start. Please type the names below.'));
      }
    };
    if (repeatPrompt) speakRef.current(promptLabel(index), languageRef.current, startListening);
    else startListening();
  };

  const beginCapture = (index: number, sequential: boolean) => {
    if (!activeRef.current || saving) return;
    stopCapture();
    captureLandmark(index,generationRef.current,sequential);
  };

  useEffect(() => {
    if (!open) return;
    activeRef.current = true;
    namesRef.current = [...emptyNames];
    setNames(namesRef.current);
    setError('');
    resetIndicators();

    // Preview uses the same microphone flow, initiated explicitly by a click.
    if (!preview) {
      const generation = generationRef.current;
      speakRef.current(text('Say 3 landmarks near your home location.'),languageRef.current,()=>{
        if (isCurrent(generation)) captureLandmark(0,generation,true);
      });
    }
    return () => {
      activeRef.current = false;
      cancelCapture();
    };
    // Start the sequence only when the pane opens; callbacks are kept in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preview]);

  const updateName = (index: number, value: string) => {
    stopCapture();
    setName(index,value);
    setError('');
  };
  const clearName = (index: number) => {
    updateName(index,'');
    document.getElementById('landmark-name-' + index)?.focus();
  };

  const save = async () => {
    const landmarkNames = namesRef.current.map(name => name.trim());
    if (landmarkNames.some(name => !name)) {
      setError(text('Please provide all three landmark names.'));
      return;
    }

    stopCapture();
    setError('');
    if (preview) { onComplete([]); return; }
    setSaving(true);
    try {
      const response = await request('/api/landmark-preferences/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landmarkNames }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(uiMessage(lang, payload?.detail || payload?.error || text('Could not save your landmarks.')));
      }
      onComplete(Array.isArray(payload?.landmarkIds) ? payload.landmarkIds : []);
    } catch (cause) {
      setError(uiMessage(lang, cause instanceof Error ? cause.message : text('Could not save your landmarks.')));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className={styles.overlay + ' ' + styles.landmarkOverlay} role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <section className={styles.panel + ' ' + styles.landmarkPanel}>
        <BolChaalArtwork variant="landmarks"/>
        {preview && onClose && <button type="button" className={styles.cancel} aria-label={text('Close')} onClick={onClose}><X size={17} aria-hidden="true"/></button>}
        <div className={styles.brand}><span className={styles.brandIcon}><AudioLines size={26} aria-hidden="true"/></span><div><strong>BolChaal.</strong><small>{text('Speak your way there')}</small></div></div>
        <div className={styles.heading}>
          <p className={styles.eyebrow}>{text('Your one-time setup')}</p>
          <h2 id="landmark-onboarding-title">{text('Make directions feel familiar')}</h2>
          <p>{text('Tell BolChaal three landmarks near your home. I’ll ask for each one separately.')}</p>
        </div>
        <div className={styles.voice}>
          <div className={styles.wave}>
            <svg className={styles.waveform} viewBox="0 0 65 40" aria-hidden="true">{[8,15,36,20,30,17,9].map((h,i)=><rect key={i} x={7+i*8} y={(40-h)/2} width="3" height={h} rx="1.5" fill="#79ac89"/>)}</svg>
            <button type="button" className={styles.mic} data-recording={listeningIndex !== null} disabled={saving}
              aria-label={text(promptingIndex !== null || listeningIndex !== null ? 'Stop recording' : 'Speak your landmarks')}
              onClick={()=>{
                if (promptingIndex !== null || listeningIndex !== null) { stopCapture(); return; }
                const first = namesRef.current.findIndex(name=>!name.trim());
                beginCapture(first===-1?0:first,true);
              }}>{promptingIndex !== null || listeningIndex !== null ? <Square size={21} aria-hidden="true"/> : <Mic size={25} aria-hidden="true"/>}</button>
            <svg className={styles.waveform} viewBox="0 0 65 40" aria-hidden="true">{[9,17,30,20,36,15,8].map((h,i)=><rect key={i} x={7+i*8} y={(40-h)/2} width="3" height={h} rx="1.5" fill="#79ac89"/>)}</svg>
          </div>
          <strong>{text('One landmark at a time')}</strong>
          <small>{text(preview ? 'Tap the microphone to speak your landmarks.' : 'Say only the landmark name after each prompt. The microphone starts automatically.')}</small>
          {promptingIndex !== null && listeningIndex === null && <strong aria-live="polite">{text('Asking for Landmark ' + (promptingIndex + 1) + '…')}</strong>}
          {listeningIndex !== null && <strong aria-live="polite">{text('Listening for Landmark ' + (listeningIndex + 1) + '…')}</strong>}
        </div>
        <div className={styles.landmarkFields}>
          {names.map((name,index)=>(
            <div key={index} className={styles.row} data-selected={listeningIndex===index} data-passed={Boolean(name.trim())}>
              <span className={styles.pin} aria-hidden="true"/>
              <div className={styles.landmarkField}>
                <MapPin size={19} aria-hidden="true"/>
                <div className="min-w-0 flex-1">
                  <label htmlFor={'landmark-name-' + index}>{landmarkLabel(index)}</label>
                  <input id={'landmark-name-' + index} value={name} disabled={saving} onChange={event=>updateName(index,event.target.value)}
                    placeholder={index===0?text('e.g. Hope Farm'):index===1?text('e.g. ITPL'):text('e.g. Brookefield')}/>
                </div>
                <div className={styles.landmarkActions}>
                  <button type="button" className={styles.landmarkMic} disabled={saving} aria-label={text('Speak landmark') + ': ' + landmarkLabel(index)} title={text('Speak landmark')}
                    data-active={listeningIndex===index || promptingIndex===index}
                    onClick={()=>listeningIndex===index || promptingIndex===index ? stopCapture() : beginCapture(index,false)}>
                    {listeningIndex===index || promptingIndex===index ? <Square size={15} aria-hidden="true"/> : <Mic size={17} aria-hidden="true"/>}
                  </button>
                  {name.trim() && <button type="button" className={styles.landmarkClear} disabled={saving} aria-label={text('Clear landmark') + ': ' + landmarkLabel(index)} title={text('Clear landmark')} onClick={()=>clearName(index)}><X size={17} aria-hidden="true"/></button>}
                </div>
              </div>
            </div>
          ))}
        </div>
        {error && <p role="alert" className={styles.error}>{uiMessage(lang,error)}</p>}
        <div className={styles.footer}>
          <p className={styles.note}>{text('Landmarks added')}: {names.filter(name=>name.trim()).length}/3</p>
          <button type="button" onClick={()=>void save()} disabled={saving||names.some(name=>!name.trim())} className={styles.continue}>
            {preview?text('Done — preview only'):saving?text('Saving your landmarks…'):text('Save and continue')}<ArrowRight size={18} aria-hidden="true"/>
          </button>
        </div>
      </section>
    </div>
  );
}
