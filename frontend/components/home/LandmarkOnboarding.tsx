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

function splitLandmarkNames(transcript: string): string[] {
  const cleaned = transcript.trim().replace(/^\\s*(?:i know|nearby landmarks are|landmarks are)\\s+/i, '');
  const ordinalWords = [
    'first', 'second', 'third', '1st', '2nd', '3rd', 'number one', 'number two', 'number three',
    'पहला', 'पहली', 'पहले', 'दूसरा', 'दूसरी', 'दूसरे', 'तीसरा', 'तीसरी', 'तीसरे',
    'ಮೊದಲನೆಯದು', 'ಎರಡನೆಯದು', 'ಮೂರನೆಯದು',
  ];
  const ordinalPattern = ordinalWords.join('|');
  const ordinalParts = cleaned
    .split(new RegExp('\\\\s+(?=(?:' + ordinalPattern + ')(?:\\\\s|[:,-]|$))', 'iu'))
    .map(part => part.replace(new RegExp('^\\\\s*(?:' + ordinalPattern + ')\\\\s*(?:(?:is|are)\\\\s+|[:,-]\\\\s*)?', 'iu'), '').trim().replace(/^[,;،؛:]+|[,;،؛:]+$/g, ''))
    .filter(Boolean);
  if (ordinalParts.length === 3) return ordinalParts;

  const commaSeparated = cleaned.split(/[,;،؛]+/).map(name => name.trim()).filter(Boolean);
  if (commaSeparated.length > 1) {
    const last = commaSeparated.pop() || '';
    const finalParts = last.split(/\\s+(?:and|&|aur|और|तथा|ಮತ್ತು)\\s+/i).map(name => name.trim()).filter(Boolean);
    return [...commaSeparated, ...finalParts];
  }

  return cleaned
    .split(/\\s+(?:and|&|aur|और|तथा|ಮತ್ತು)\\s+/i)
    .map(name => name.trim())
    .filter(Boolean);
}

export default function LandmarkOnboarding({ open, language, request, speak, onComplete }: Props) {
  const [names, setNames] = useState<string[]>(emptyNames);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speakRef = useRef(speak);
  const namesRef = useRef(names);

  speakRef.current = speak;
  namesRef.current = names;

  useEffect(() => {
    if (!open) return;
    setNames(emptyNames);
    setError('');
    speakRef.current(
      'Say all three in one go: first [landmark], second [landmark], third [landmark].',
      language,
    );
  }, [open, language]);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
    }
  }, [open]);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  const updateName = (index: number, value: string) => {
    setNames(current => current.map((name, i) => i === index ? value : name));
    setError('');
  };

  const startVoiceInput = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    recognitionRef.current?.stop();
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      const message = 'Voice input is not supported in this browser. Please type the three landmark names.';
      setError(message);
      speakRef.current(message, language);
      return;
    }

    const recognition = new Recognition();
    recognition.lang = language === 'Hindi' ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => {
      setListening(true);
      setError('');
    };
    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      const heardNames = splitLandmarkNames(transcript);
      if (heardNames.length !== 3) {
        const partial = heardNames.slice(0, 3);
        setNames([partial[0] || '', partial[1] || '', partial[2] || '']);
        const message = heardNames.length
          ? `I heard ${heardNames.length} names. Please try again and say all three, separated by commas.`
          : 'I could not separate the three names. Please try again, using commas between them.';
        setError(message);
        speakRef.current(message, language);
        return;
      }
      const nextNames = heardNames.slice(0, 3);
      setNames(nextNames);
      setError('');
      speakRef.current(`I heard ${nextNames.join(', ')}.`, language);
    };
    recognition.onerror = event => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListening(false);
        const message = event?.error === 'not-allowed'
          ? 'Microphone access is blocked. Allow microphone access in your browser, or type the names.'
          : 'I could not hear all three names. Please try again or type them.';
        setError(message);
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListening(false);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      const message = 'Voice input could not start. Please try again or type the names.';
      setError(message);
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
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-[2rem] bg-white shadow-2xl ring-1 ring-white/20">
        <div className="bg-gradient-to-br from-teal-800 via-teal-700 to-cyan-700 px-6 py-7 text-white sm:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-100">Your one-time setup</p>
          <h2 id="landmark-onboarding-title" className="mt-2 text-2xl font-bold sm:text-3xl">Make directions feel familiar</h2>
          <p className="mt-2 max-w-lg text-sm leading-6 text-teal-50">Tell BolChaal three nearby landmarks you recognize. Say all three in one go, or type them below.</p>
          <div className="mt-5 flex items-center gap-3 rounded-2xl border border-white/20 bg-white/10 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15 text-xl" aria-hidden="true">🎙️</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">One voice recording. Three places.</p>
              <p className="text-xs leading-5 text-teal-100">Example: “First Hope Farm, second ITPL, third Brookefield.”</p>
            </div>
            <button
              type="button"
              onClick={startVoiceInput}
              disabled={saving}
              aria-pressed={listening}
              className={`shrink-0 rounded-xl px-4 py-3 text-sm font-bold transition disabled:opacity-50 ${listening ? 'bg-rose-100 text-rose-800' : 'bg-white text-teal-800 hover:bg-teal-50'}`}
            >
              {listening ? 'Stop' : 'Speak all 3'}
            </button>
          </div>
          {listening && (
            <p aria-live="polite" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-white">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-300" />
              Listening… say all three names
            </p>
          )}
        </div>

        <div className="space-y-3 px-6 py-6 sm:px-8">
          {names.map((name, index) => (
            <div key={index} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 transition focus-within:border-teal-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-100">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-100 text-sm font-bold text-teal-800">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <label htmlFor={`landmark-name-${index}`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Landmark {index + 1}</label>
                <input
                  id={`landmark-name-${index}`}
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
