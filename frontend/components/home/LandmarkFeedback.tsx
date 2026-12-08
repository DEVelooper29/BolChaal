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
  saving: boolean;
  error: string;
  speak: (text: string, language?: string) => void;
  onAnswer: (helpful: boolean | null) => void;
};

const localeFor = (language: string) => language === 'Hindi'
  ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';

function interpretAnswer(transcript: string): boolean | null | 'unknown' {
  const value = transcript.toLocaleLowerCase().trim();
  if (/\b(yes|yeah|yep|yup|helpful|useful|good)\b/u.test(value)
    || ['हो', 'हाँ', 'हां', 'मददगार', 'उपयोगी', 'ಉಪಯುಕ್ತ', 'ಹೌದು'].some(word => value.includes(word))) return true;
  if (/\b(no|nope|not helpful|unhelpful)\b/u.test(value)
    || ['नहीं', 'नही', 'बेकार', 'सहायता नहीं', 'ಸಹಾಯವಾಗಲಿಲ್ಲ', 'ಇಲ್ಲ'].some(word => value.includes(word))) return false;
  if (/\b(skip|later|cancel)\b/u.test(value)
    || ['छोड़ो', 'छोड़िए', 'बाद में', 'ಬೇಡ', 'ಬಿಟ್ಟುಬಿಡಿ'].some(word => value.includes(word))) return null;
  return 'unknown';
}

export default function LandmarkFeedback({ open, language, saving, error, speak, onAnswer }: Props) {
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speakRef = useRef(speak);
  const answerRef = useRef(onAnswer);
  const resolvedRef = useRef(false);

  speakRef.current = speak;
  answerRef.current = onAnswer;

  const startListening = () => {
    if (saving || resolvedRef.current || listening) return;
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      const message = 'Voice feedback is not supported in this browser. Please use the answer buttons.';
      setVoiceError(message);
      speakRef.current(message, language);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = localeFor(language);
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => {
      setListening(true);
      setVoiceError('');
    };
    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      const answer = interpretAnswer(transcript);
      if (answer === 'unknown') {
        const message = 'I did not catch that. Please say yes, no, or skip.';
        setVoiceError(message);
        speakRef.current(message, language);
        return;
      }
      resolvedRef.current = true;
      recognition.stop();
      answerRef.current(answer);
    };
    recognition.onerror = () => {
      if (recognitionRef.current === recognition) {
        setListening(false);
        const message = 'I could not hear your answer. Tap the microphone and try again.';
        setVoiceError(message);
        speakRef.current(message, language);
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
      const message = 'Microphone could not start. Tap again or use an answer button.';
      setVoiceError(message);
      speakRef.current(message, language);
    }
  };

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
      resolvedRef.current = false;
      return;
    }
    resolvedRef.current = false;
    setVoiceError('');
    speakRef.current(
      'Your journey is complete. Were the landmarks I mentioned along the way helpful? Say yes, no, or skip. You can also tap the microphone to answer.',
      language,
    );
    // Try hands-free listening first. If the browser requires a user gesture,
    // the visible microphone button remains available as a fallback.
    const timer = window.setTimeout(startListening, 6500);
    return () => window.clearTimeout(timer);
    // startListening reads current refs and the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, language]);

  useEffect(() => {
    if (error) speakRef.current(error, language);
  }, [error, language]);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/55 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="landmark-feedback-title" className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Journey complete</p>
        <h2 id="landmark-feedback-title" className="mt-2 text-xl font-bold text-slate-900">Were the landmarks helpful?</h2>
        <p className="mt-2 text-sm text-slate-600">You can answer by speaking. Say “yes”, “no”, or “skip”.</p>
        <div aria-live="polite" className="mt-4 min-h-8 text-sm">
          {listening ? (
            <span className="inline-flex items-center gap-2 font-semibold text-rose-700">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-600" />
              Listening… say yes, no, or skip
            </span>
          ) : saving ? (
            <span className="text-teal-800">Saving your feedback…</span>
          ) : (
            <span className="text-slate-500">{voiceError || 'Tap the microphone to answer by voice.'}</span>
          )}
        </div>
        {error && <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button type="button" disabled={saving} onClick={() => { resolvedRef.current = true; onAnswer(true); }} className="rounded-xl bg-teal-700 px-4 py-3 font-semibold text-white disabled:opacity-50">Yes, helpful</button>
          <button type="button" disabled={saving} onClick={() => { resolvedRef.current = true; onAnswer(false); }} className="rounded-xl border border-slate-300 px-4 py-3 font-semibold text-slate-800 disabled:opacity-50">Not helpful</button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" disabled={saving || listening} onClick={startListening} className="flex-1 rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 font-semibold text-teal-800 disabled:opacity-50">
            {listening ? 'Listening…' : '🎙️ Answer by voice'}
          </button>
          <button type="button" disabled={saving} onClick={() => { resolvedRef.current = true; onAnswer(null); }} className="rounded-xl px-3 py-3 text-sm text-slate-500 disabled:opacity-50">Skip</button>
        </div>
      </section>
    </div>
  );
}
