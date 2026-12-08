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
  saving: boolean;
  error: string;
  speak: (text: string, language?: string) => void;
  onAnswer: (helpful: boolean | null) => void;
};

const localeFor = (language: string) => language === 'Hindi'
  ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';

function interpretAnswer(transcript: string): boolean | null | 'unknown' {
  const value = transcript.toLocaleLowerCase().trim();
  if (/\\b(yes|yeah|yep|yup|helpful|useful|good)\\b/u.test(value)
    || ['हो', 'हाँ', 'हां', 'मददगार', 'उपयोगी', 'ಉಪಯುಕ್ತ', 'ಹೌದು'].some(word => value.includes(word))) return true;
  if (/\\b(no|nope|not helpful|unhelpful)\\b/u.test(value)
    || ['नहीं', 'नही', 'बेकार', 'सहायता नहीं', 'ಸಹಾಯವಾಗಲಿಲ್ಲ', 'ಇಲ್ಲ'].some(word => value.includes(word))) return false;
  if (/\\b(skip|later|cancel)\\b/u.test(value)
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
  const listeningRef = useRef(false);
  const startingRef = useRef(false);
  const activeRef = useRef(false);
  const microphoneReadyRef = useRef(false);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const receivedResultRef = useRef(false);
  const blockedRef = useRef(false);

  speakRef.current = speak;
  answerRef.current = onAnswer;

  const clearRetryTimer = () => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const startListening = async () => {
    if (!activeRef.current || saving || resolvedRef.current || listeningRef.current || startingRef.current) return;
    const speechWindow = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError('Voice recognition is unavailable in this browser. Please choose an answer below.');
      return;
    }

    startingRef.current = true;
    try {
      // Request microphone permission explicitly when the feedback form opens.
      // Once granted, stop this temporary stream; SpeechRecognition opens its own input.
      if (!microphoneReadyRef.current) {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone access is unavailable in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(track => track.stop());
        microphoneReadyRef.current = true;
      }
      if (!activeRef.current || resolvedRef.current) return;

      const recognition = new Recognition();
      recognition.lang = localeFor(language);
      recognition.interimResults = false;
      recognition.continuous = false;
      receivedResultRef.current = false;
      blockedRef.current = false;
      recognition.onstart = () => {
        listeningRef.current = true;
        setListening(true);
        setVoiceError('');
      };
      recognition.onresult = event => {
        const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
        if (!transcript) return;
        receivedResultRef.current = true;
        const answer = interpretAnswer(transcript);
        if (answer === 'unknown') {
          setVoiceError(`I heard “${transcript}”. Please say yes, no, or skip.`);
          recognition.stop();
          return;
        }
        resolvedRef.current = true;
        clearRetryTimer();
        recognition.stop();
        answerRef.current(answer);
      };
      recognition.onerror = event => {
        listeningRef.current = false;
        setListening(false);
        if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
          blockedRef.current = true;
          setVoiceError('Microphone access is blocked. Allow microphone access in your browser, or choose an answer below.');
        } else if (event?.error === 'no-speech' || event?.error === 'audio-capture') {
          setVoiceError('I did not hear you. Listening again…');
        } else if (event?.error !== 'aborted') {
          setVoiceError('Voice recognition stopped. Trying again…');
        }
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) recognitionRef.current = null;
        listeningRef.current = false;
        setListening(false);

        // Some browsers end a session without firing a no-speech error.
        // Retry every empty/unclear session, not only sessions with a specific error.
        if (activeRef.current && !resolvedRef.current && !blockedRef.current && retryCountRef.current < 3) {
          retryCountRef.current += 1;
          clearRetryTimer();
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            void startListening();
          }, 900);
        } else if (activeRef.current && !resolvedRef.current && !blockedRef.current) {
          setVoiceError('I could not hear an answer. Please choose Yes, No, or Skip below.');
        }
      };
      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        listeningRef.current = false;
        setListening(false);
        setVoiceError('Microphone could not start. Please choose an answer below.');
      }
    } catch (cause) {
      const denied = cause instanceof DOMException && (cause.name === 'NotAllowedError' || cause.name === 'PermissionDeniedError');
      blockedRef.current = true;
      setVoiceError(denied
        ? 'Microphone permission was denied. Allow it in your browser settings, or choose an answer below.'
        : 'Could not access the microphone. Please check browser permissions or choose an answer below.');
    } finally {
      startingRef.current = false;
    }
  };

  const answer = (value: boolean | null) => {
    resolvedRef.current = true;
    clearRetryTimer();
    recognitionRef.current?.stop();
    answerRef.current(value);
  };

  useEffect(() => {
    if (!open) {
      activeRef.current = false;
      clearRetryTimer();
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      listeningRef.current = false;
      startingRef.current = false;
      setListening(false);
      resolvedRef.current = false;
      retryCountRef.current = 0;
      receivedResultRef.current = false;
      blockedRef.current = false;
      microphoneReadyRef.current = false;
      return;
    }

    activeRef.current = true;
    resolvedRef.current = false;
    retryCountRef.current = 0;
    receivedResultRef.current = false;
    blockedRef.current = false;
    setVoiceError('');
    speakRef.current(
      'Were the landmarks helpful? Say yes, no, or skip.',
      language,
    );
    // Start after the short spoken question. The browser may show a microphone permission prompt.
    const timer = window.setTimeout(() => { void startListening(); }, 4500);
    return () => {
      activeRef.current = false;
      window.clearTimeout(timer);
      clearRetryTimer();
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      listeningRef.current = false;
      startingRef.current = false;
    };
    // startListening reads current refs and the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, language]);

  useEffect(() => {
    if (error) speakRef.current(error, language);
  }, [error, language]);

  useEffect(() => () => {
    activeRef.current = false;
    clearRetryTimer();
    recognitionRef.current?.stop();
  }, []);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm">
      <section role="dialog" aria-modal="true" aria-labelledby="landmark-feedback-title" className="w-full max-w-md overflow-hidden rounded-[2rem] bg-white shadow-2xl ring-1 ring-white/20">
        <div className="bg-gradient-to-br from-indigo-950 via-slate-900 to-teal-900 px-6 py-7 text-white">
          <div className="flex items-center justify-between">
            <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-teal-100">Journey complete</span>
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/10 text-xl" aria-hidden="true">✦</span>
          </div>
          <h2 id="landmark-feedback-title" className="mt-5 text-2xl font-bold">How was the landmark guidance?</h2>
          <p className="mt-2 text-sm leading-6 text-slate-300">Your feedback helps BolChaal choose more useful landmarks on your next journey.</p>
        </div>

        <div className="px-6 py-6">
          <div aria-live="polite" className="flex min-h-[68px] items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${listening ? 'bg-rose-100 text-rose-700' : 'bg-teal-100 text-teal-800'}`} aria-hidden="true">
              {listening ? '🎙️' : '♪'}
            </span>
            <div className="min-w-0">
              {listening ? (
                <>
                  <p className="text-sm font-bold text-rose-700">I’m listening</p>
                  <p className="text-xs text-slate-600">Say “yes”, “no”, or “skip”.</p>
                </>
              ) : saving ? (
                <>
                  <p className="text-sm font-bold text-teal-800">Saving your feedback</p>
                  <p className="text-xs text-slate-600">Thank you for helping improve BolChaal.</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold text-slate-800">{voiceError || 'Voice listening will start automatically'}</p>
                  <p className="text-xs text-slate-500">You can also select an answer below.</p>
                </>
              )}
            </div>
            {listening && <span className="ml-auto flex shrink-0 items-center gap-1" aria-hidden="true"><i className="h-2 w-1 animate-pulse rounded-full bg-rose-400" /><i className="h-4 w-1 animate-pulse rounded-full bg-rose-500 [animation-delay:120ms]" /><i className="h-3 w-1 animate-pulse rounded-full bg-rose-400 [animation-delay:240ms]" /></span>}
          </div>

          {error && <p role="alert" className="mt-3 rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

          <div className="mt-5 grid grid-cols-2 gap-3">
            <button type="button" disabled={saving} onClick={() => answer(true)} className="rounded-2xl bg-teal-700 px-4 py-4 text-left text-white shadow-lg shadow-teal-700/15 transition hover:-translate-y-0.5 hover:bg-teal-800 disabled:opacity-50">
              <span className="block text-lg" aria-hidden="true">👍</span>
              <span className="mt-2 block text-sm font-bold">Yes, helpful</span>
            </button>
            <button type="button" disabled={saving} onClick={() => answer(false)} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-left text-slate-800 transition hover:-translate-y-0.5 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50">
              <span className="block text-lg" aria-hidden="true">👎</span>
              <span className="mt-2 block text-sm font-bold">No, not helpful</span>
            </button>
          </div>
          <button type="button" disabled={saving} onClick={() => answer(null)} className="mt-3 w-full rounded-xl px-4 py-3 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50">Skip feedback</button>
        </div>
      </section>
    </div>
  );
}
