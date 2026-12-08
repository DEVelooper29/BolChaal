'use client';

import { useEffect, useRef, useState } from 'react';

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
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

export default function LandmarkOnboarding({ open, language, request, speak, onComplete }: Props) {
  const [names, setNames] = useState<string[]>(emptyNames);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listeningIndex, setListeningIndex] = useState<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speakRef = useRef(speak);
  const namesRef = useRef(names);

  speakRef.current = speak;
  namesRef.current = names;

  useEffect(() => {
    if (!open) return;
    speakRef.current(
      'Let us set up your familiar landmarks. Tell me the names of three places you know nearby. You can type each name or tap its microphone and speak. You do not need to choose from a list. I will find the closest matching landmarks for you.',
      language,
    );
  }, [open, language]);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListeningIndex(null);
    }
  }, [open]);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  const updateName = (index: number, value: string) => {
    setNames(current => current.map((name, i) => i === index ? value : name));
    setError('');
  };

  const startVoiceInput = (index: number) => {
    if (listeningIndex === index) {
      recognitionRef.current?.stop();
      setListeningIndex(null);
      return;
    }
    recognitionRef.current?.stop();
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      const message = 'Voice input is not supported in this browser. Please type the landmark name.';
      setError(message);
      speakRef.current(message, language);
      return;
    }

    const recognition = new Recognition();
    recognition.lang = language === 'Hindi' ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => {
      setListeningIndex(index);
      setError('');
      speakRef.current('Listening. Please say the landmark name.', language);
    };
    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      if (transcript) {
        updateName(index, transcript);
        speakRef.current(`Got it. ${transcript}.`, language);
      }
    };
    recognition.onerror = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListeningIndex(null);
        const message = 'I could not recognize that. Please try again or type the landmark name.';
        setError(message);
        speakRef.current(message, language);
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListeningIndex(null);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListeningIndex(null);
      const message = 'Voice input could not start. Please try again or type the place name.';
      setError(message);
      speakRef.current(message, language);
    }
  };

  const save = async () => {
    const landmarkNames = namesRef.current.map(name => name.trim());
    if (landmarkNames.some(name => !name)) {
      const message = 'Please provide all three landmark names.';
      setError(message);
      speakRef.current(message, language);
      return;
    }

    setSaving(true);
    setError('');
    speakRef.current('Saving your landmarks. I will match them in the background.', language);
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
      recognitionRef.current?.stop();
      const matchedCount = Number(payload?.matchedCount ?? 0);
      speakRef.current(
        matchedCount
          ? 'Your landmarks have been saved. I will use the matching places to make your directions more familiar.'
          : 'Your landmark names have been saved. I will keep improving your directions as I learn more about the places around you.',
        language,
      );
      onComplete(Array.isArray(payload?.landmarkIds) ? payload.landmarkIds : []);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not save your landmarks.';
      setError(message);
      speakRef.current(message, language);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/65 p-4" role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">One-time setup</p>
          <h2 id="landmark-onboarding-title" className="mt-2 text-2xl font-bold text-slate-900">Tell BolChaal three familiar places</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Just tell us three nearby landmarks you recognize. Speak or type their names. BolChaal will automatically find the best matches; you do not need to choose from search results.</p>
        </div>
        <div className="space-y-3">
          {names.map((name, index) => {
            const isListening = listeningIndex === index;
            return (
              <section key={index} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
                <label htmlFor={`landmark-name-${index}`} className="mb-2 block text-sm font-semibold text-slate-800">Landmark {index + 1}</label>
                <div className="flex gap-2">
                  <input
                    id={`landmark-name-${index}`}
                    value={name}
                    onChange={event => updateName(index, event.target.value)}
                    placeholder={index === 0 ? 'e.g. Siddapura temple' : 'Name of a nearby place'}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-3 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
                  />
                  <button
                    type="button"
                    onClick={() => startVoiceInput(index)}
                    disabled={saving}
                    className={`relative rounded-xl border px-4 text-slate-700 transition-colors disabled:opacity-50 ${isListening ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-300 hover:bg-slate-50'}`}
                    aria-label={isListening ? `Stop listening for landmark ${index + 1}` : `Speak landmark ${index + 1}`}
                    aria-pressed={isListening}
                  >
                    <span aria-hidden="true" className="text-lg">🎙️</span>
                    {isListening && <span className="absolute -right-1 -top-1 h-3 w-3 animate-ping rounded-full bg-rose-500" />}
                  </button>
                </div>
                <div aria-live="polite" className="mt-2 min-h-5 text-xs">
                  {isListening && (
                    <span className="inline-flex items-center gap-2 font-semibold text-rose-700">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                      Listening… speak now
                    </span>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-5 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{names.filter(name => name.trim()).length} of 3 names provided</p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || names.some(name => !name.trim())}
            className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save and continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
