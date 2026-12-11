'use client';

import { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MapPin, Check, ArrowRight, X } from 'lucide-react';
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
};

const emptyNames = ['', '', ''];

const localeFor = (language: UiLanguage) => language === 'Hindi' ? 'hi-IN' : 'en-IN';

export default function LandmarkOnboarding({ open, language, request, speak, onComplete, preview = false, onClose }: Props) {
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
  const namesRef = useRef(names);
  const retryRef = useRef(0);
  const blockedRef = useRef(false);
  const speakRef = useRef(speak);
  const languageRef = useRef(language);

  namesRef.current = names;
  speakRef.current = speak;
  languageRef.current = language;

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopRecognition = () => {
    clearTimer();
    const current = recognitionRef.current;
    recognitionRef.current = null;
    current?.stop();
  };

  const startListeningForLandmark = (index: number) => {
    if (!activeRef.current) return;

    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setError(text('Voice recognition is unavailable. Please type the three landmark names below.'));
      setPromptingIndex(null);
      return;
    }

    let receivedTranscript = false;
    let blocked = false;
    const recognition = new Recognition();
    recognition.lang = localeFor(languageRef.current === 'Hindi' ? 'Hindi' : 'English');
    recognition.interimResults = false;
    recognition.continuous = false;

    recognition.onstart = () => {
      setListeningIndex(index);
      setError('');
    };

    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      if (!transcript || !activeRef.current) return;

      receivedTranscript = true;
      retryRef.current = 0;
      setNames(current => {
        const next = current.map((name, i) => i === index ? transcript : name);
        namesRef.current = next;
        return next;
      });
      setListeningIndex(null);
    };

    recognition.onerror = event => {
      if (!activeRef.current) return;
      setListeningIndex(null);
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        blocked = true;
        blockedRef.current = true;
        setError(text('Microphone access is blocked. Allow it in your browser, or type the names below.'));
      } else if (event?.error !== 'aborted') {
        setError(text('I did not catch that. Listening again…'));
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setListeningIndex(current => current === index ? null : current);
      if (!activeRef.current || blocked || blockedRef.current) return;

      if (!receivedTranscript) {
        if (retryRef.current < 2) {
          retryRef.current += 1;
          timerRef.current = window.setTimeout(() => captureLandmark(index), 500);
        } else {
          setPromptingIndex(null);
          setError(text('I could not hear Landmark ' + (index + 1) + '. You can type it in the field below.'));
        }
        return;
      }

      if (index < 2) {
        timerRef.current = window.setTimeout(() => captureLandmark(index + 1), 350);
      } else {
        setPromptingIndex(null);
        speakRef.current(text('Thank you. I have all three landmarks.'), languageRef.current);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListeningIndex(null);
      setPromptingIndex(null);
      setError(text('The microphone could not start. Please type the names below.'));
    }
  };

  const captureLandmark = (index: number) => {
    if (!activeRef.current || index > 2) return;
    setPromptingIndex(index);
    setListeningIndex(null);
    setError('');
    speakRef.current(promptLabel(index), languageRef.current, () => {
      // Start listening only after the spoken landmark prompt has finished.
      startListeningForLandmark(index);
    });
  };

  useEffect(() => {
    if (!open) {
      activeRef.current = false;
      stopRecognition();
      setPromptingIndex(null);
      setListeningIndex(null);
      return;
    }

    activeRef.current = true;
    blockedRef.current = false;
    retryRef.current = 0;
    setNames(emptyNames);
    namesRef.current = emptyNames;
    setError('');
    setPromptingIndex(null);
    setListeningIndex(null);

    // Opening a developer preview must not automatically request microphone access.
    if (preview) return () => { activeRef.current = false; stopRecognition(); };
    speakRef.current(text('Say 3 landmarks near your home location.'), languageRef.current, async () => {
      if (!activeRef.current) return;
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone access is unavailable.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(track => track.stop());
        if (activeRef.current) captureLandmark(0);
      } catch {
        if (activeRef.current) {
          setError(text('Allow microphone access to speak the landmarks, or type all three below.'));
        }
      }
    });

    return () => {
      activeRef.current = false;
      stopRecognition();
    };
    // The sequence starts once per opening; refs keep callbacks current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preview]);

  const updateName = (index: number, value: string) => {
    setNames(current => {
      const next = current.map((name, i) => i === index ? value : name);
      namesRef.current = next;
      return next;
    });
    setError('');
  };

  const save = async () => {
    const landmarkNames = namesRef.current.map(name => name.trim());
    if (landmarkNames.some(name => !name)) {
      setError(text('Please provide all three landmark names.'));
      return;
    }

    activeRef.current = false;
    stopRecognition();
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
            <span className={styles.mic} data-recording={listeningIndex !== null} aria-hidden="true"><Mic size={25}/></span>
            <svg className={styles.waveform} viewBox="0 0 65 40" aria-hidden="true">{[9,17,30,20,36,15,8].map((h,i)=><rect key={i} x={7+i*8} y={(40-h)/2} width="3" height={h} rx="1.5" fill="#79ac89"/>)}</svg>
          </div>
          <strong>{text('One landmark at a time')}</strong>
          <small>{text('Say only the landmark name after each prompt. The microphone starts automatically.')}</small>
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
                  <input id={'landmark-name-' + index} value={name} onChange={event=>updateName(index,event.target.value)}
                    placeholder={index===0?text('e.g. Hope Farm'):index===1?text('e.g. ITPL'):text('e.g. Brookefield')}/>
                </div>
                {name.trim() && <span aria-label={text('Name entered')}><Check size={18}/></span>}
              </div>
            </div>
          ))}
        </div>
        {error && <p role="alert" className={styles.error}>{uiMessage(lang,error)}</p>}
        <div className={styles.footer}>
          <p className={styles.note}>{text('Landmarks added')}: {names.filter(name=>name.trim()).length}/3</p>
          <button type="button" onClick={()=>void save()} disabled={saving||names.some(name=>!name.trim())} className={styles.continue}>
            {saving?text('Saving your landmarks…'):text('Save and continue')}<ArrowRight size={18} aria-hidden="true"/>
          </button>
        </div>
      </section>
    </div>
  );
}
