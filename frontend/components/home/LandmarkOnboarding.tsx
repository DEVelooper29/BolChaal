'use client';

import { useEffect, useRef, useState } from 'react';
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
};

const emptyNames = ['', '', ''];

const localeFor = (language: UiLanguage) => language === 'Hindi' ? 'hi-IN' : 'en-IN';

export default function LandmarkOnboarding({ open, language, request, speak, onComplete }: Props) {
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
  }, [open]);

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
    setSaving(true);
    setError('');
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
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[2rem] bg-white shadow-2xl ring-1 ring-white/20">
        <div className="bg-gradient-to-br from-teal-800 via-teal-700 to-cyan-700 px-6 py-7 text-white sm:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-100">{text('Your one-time setup')}</p>
          <h2 id="landmark-onboarding-title" className="mt-2 text-2xl font-bold sm:text-3xl">{text('Make directions feel familiar')}</h2>
          <p className="mt-2 max-w-lg text-sm leading-6 text-teal-50">{text('Tell BolChaal three landmarks near your home. I’ll ask for each one separately.')}</p>
          <div className="mt-5 rounded-2xl border border-white/20 bg-white/10 p-4">
            <p className="text-sm font-semibold">{text('One landmark at a time')}</p>
            <p className="mt-1 text-xs leading-5 text-teal-100">{text('Say only the landmark name after each prompt. The microphone starts automatically.')}</p>
            {promptingIndex !== null && listeningIndex === null && (
              <p aria-live="polite" className="mt-3 text-sm font-semibold text-white">
                {text('Asking for Landmark ' + (promptingIndex + 1) + '…')}
              </p>
            )}
            {listeningIndex !== null && (
              <p aria-live="polite" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-300" />
                {text('Listening for Landmark ' + (listeningIndex + 1) + '…')}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-3 px-6 py-6 sm:px-8">
          {names.map((name, index) => (
            <div key={index} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 transition focus-within:border-teal-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-100">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-100 text-sm font-bold text-teal-800">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <label htmlFor={'landmark-name-' + index} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{landmarkLabel(index)}</label>
                <input
                  id={'landmark-name-' + index}
                  value={name}
                  onChange={event => updateName(index, event.target.value)}
                  placeholder={index === 0 ? text('e.g. Hope Farm') : index === 1 ? text('e.g. ITPL') : text('e.g. Brookefield')}
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:font-normal placeholder:text-slate-400"
                />
              </div>
              {name.trim() && <span className="text-teal-700" aria-label={text("Name entered")}>✓</span>}
            </div>
          ))}
          {error && <p role="alert" className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-700" >{uiMessage(lang, error)}</p>}
          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs font-medium text-slate-500">{text('Landmarks added')}: {names.filter(name => name.trim()).length}/3</p>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || names.some(name => !name.trim())}
              className="rounded-xl bg-teal-700 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-teal-700/15 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? text('Saving your landmarks…') : text('Save and continue')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
