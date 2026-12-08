'use client';

import { useEffect, useRef, useState } from 'react';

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
  speak: (text: string, language?: string) => void;
  onComplete: (ids: string[]) => void;
};

const emptyNames = ['', '', ''];

const localeFor = (language: string) => language === 'Hindi'
  ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';

export default function LandmarkOnboarding({ open, language, request, speak, onComplete }: Props) {
  const [names, setNames] = useState<string[]>(emptyNames);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listeningIndex, setListeningIndex] = useState<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const namesRef = useRef(names);
  const retryRef = useRef(0);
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
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListeningIndex(null);
  };

  const captureLandmark = (index: number) => {
    if (!activeRef.current || index > 2) return;
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setError('Voice recognition is unavailable. Please type the landmark names below.');
      return;
    }

    speakRef.current(\`Landmark \${index + 1}\`, languageRef.current);
    timerRef.current = window.setTimeout(() => {
      if (!activeRef.current) return;
      const recognition = new Recognition();
      recognition.lang = localeFor(languageRef.current);
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onstart = () => {
        setListeningIndex(index);
        setError('');
      };
      recognition.onresult = event => {
        const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
        if (!transcript) return;
        retryRef.current = 0;
        setNames(current => current.map((name, i) => i === index ? transcript : name));
        setListeningIndex(null);
        recognitionRef.current = null;
        if (index < 2) {
          timerRef.current = window.setTimeout(() => captureLandmark(index + 1), 500);
        } else {
          speakRef.current('Thank you. I have all three landmarks.', languageRef.current);
        }
      };
      recognition.onerror = event => {
        if (!activeRef.current) return;
        setListeningIndex(null);
        recognitionRef.current = null;
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          setError('Microphone access is blocked. Allow it in your browser, or type the names below.');
          return;
        }
        if (retryRef.current < 2) {
          retryRef.current += 1;
          speakRef.current('I did not catch that. Please say the landmark again.', languageRef.current);
          timerRef.current = window.setTimeout(() => captureLandmark(index), 900);
        } else {
          setError(\`I could not hear Landmark \${index + 1}. You can type it below and continue.\`);
        }
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
          setListeningIndex(current => current === index ? null : current);
        }
      };
      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        setListeningIndex(null);
        setError('The microphone could not start. Please type the names below.');
      }
    }, 1200);
  };

  useEffect(() => {
    if (!open) {
      activeRef.current = false;
      stopRecognition();
      return;
    }

    activeRef.current = true;
    setNames(emptyNames);
    setError('');
    retryRef.current = 0;
    speakRef.current('Say 3 landmarks near your home location.', languageRef.current);

    // Request permission up front so each landmark can be captured hands-free.
    const prepareMicrophone = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone access is unavailable.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(track => track.stop());
        if (activeRef.current) {
          timerRef.current = window.setTimeout(() => captureLandmark(0), 1800);
        }
      } catch {
        if (activeRef.current) {
          setError('Allow microphone access to speak the landmarks, or type all three below.');
        }
      }
    };
    void prepareMicrophone();

    return () => {
      activeRef.current = false;
      stopRecognition();
    };
    // The voice flow starts once per opening; refs keep callbacks current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const updateName = (index: number, value: string) => {
    setNames(current => current.map((name, i) => i === index ? value : name));
    setError('');
  };

  const save = async () => {
    const landmarkNames = namesRef.current.map(name => name.trim());
    if (landmarkNames.some(name => !name)) {
      setError('Please provide all three landmark names.');
      return;
    }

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
        throw new Error(payload?.detail || payload?.error || 'Could not save your landmarks.');
      }
      activeRef.current = false;
      stopRecognition();
      onComplete(Array.isArray(payload?.landmarkIds) ? payload.landmarkIds : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your landmarks.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[2rem] bg-white shadow-2xl ring-1 ring-white/20">
        <div className="bg-gradient-to-br from-teal-800 via-teal-700 to-cyan-700 px-6 py-7 text-white sm:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-100">Your one-time setup</p>
          <h2 id="landmark-onboarding-title" className="mt-2 text-2xl font-bold sm:text-3xl">Make directions feel familiar</h2>
          <p className="mt-2 max-w-lg text-sm leading-6 text-teal-50">Tell BolChaal three landmarks near your home. I’ll ask for them one at a time.</p>
          <div className="mt-5 rounded-2xl border border-white/20 bg-white/10 p-4">
            <p className="text-sm font-semibold">Speak when each landmark is announced</p>
            <p className="mt-1 text-xs leading-5 text-teal-100">The microphone starts automatically for Landmark 1, 2, and 3.</p>
            {listeningIndex !== null && (
              <p aria-live="polite" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-300" />
                Listening for Landmark {listeningIndex + 1}…
              </p>
            )}
          </div>
        </div>

        <div className="space-y-3 px-6 py-6 sm:px-8">
          {names.map((name, index) => (
            <div key={index} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 transition focus-within:border-teal-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-100">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-100 text-sm font-bold text-teal-800">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <label htmlFor={\`landmark-name-\${index}\`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Landmark {index + 1}</label>
                <input
                  id={\`landmark-name-\${index}\`}
                  value={name}
                  onChange={event => updateName(index, event.target.value)}
                  placeholder={index === 0 ? 'e.g. Hope Farm' : index === 1 ? 'e.g. ITPL' : 'e.g. Brookefield'}
                  className="w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:font-normal placeholder:text-slate-400"
                />
              </div>
              {name.trim() && <span className="text-teal-700" aria-label="Name entered">✓</span>}
            </div>
          ))}
          {error && <p role="alert" className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-700">{error}</p>}
          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs font-medium text-slate-500">{names.filter(name => name.trim()).length} of 3 landmarks added</p>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || names.some(name => !name.trim())}
              className="rounded-xl bg-teal-700 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-teal-700/15 transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? 'Saving your landmarks…' : 'Save and continue'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
