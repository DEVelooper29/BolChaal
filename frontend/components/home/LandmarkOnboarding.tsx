'use client';

import { useEffect, useRef, useState } from 'react';

type Match = { id: string; name: string; category?: string | null };
type Slot = {
  query: string;
  results: Match[];
  selected: Match | null;
  loading: boolean;
  searched: boolean;
};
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
  onComplete: (ids: string[]) => void;
};

const emptySlot = (): Slot => ({
  query: '',
  results: [],
  selected: null,
  loading: false,
  searched: false,
});

export default function LandmarkOnboarding({ open, language, request, onComplete }: Props) {
  const [slots, setSlots] = useState<Slot[]>([emptySlot(), emptySlot(), emptySlot()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listeningIndex, setListeningIndex] = useState<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const requestRef = useRef(request);
  const searchSequenceRef = useRef([0, 0, 0]);

  requestRef.current = request;

  const queryKey = slots.map(slot => slot.query.trim()).join('\u0000');

  const update = (index: number, patch: Partial<Slot>) => {
    setSlots(current => current.map((slot, i) => i === index ? { ...slot, ...patch } : slot));
  };

  // Search typed input and speech transcripts automatically. A short debounce
  // avoids sending a request for every keystroke; sequence guards ignore stale
  // responses when a user edits a query while an earlier request is in flight.
  useEffect(() => {
    if (!open) return;

    const queries = slots.map(slot => slot.query.trim());
    const timers: Array<ReturnType<typeof setTimeout> | undefined> = [];

    queries.forEach((query, index) => {
      const sequence = ++searchSequenceRef.current[index];
      if (query.length < 2 || slots[index].selected) return;

      timers[index] = setTimeout(async () => {
        update(index, { loading: true, results: [], searched: false });
        try {
          const response = await requestRef.current(
            `/api/landmark-preferences/search?q=${encodeURIComponent(query)}`,
          );
          const payload = await response.json().catch(() => null);
          if (!response.ok) {
            const serverMessage =
              (typeof payload?.error === 'string' && payload.error) ||
              (typeof payload?.detail === 'string' && payload.detail) ||
              (typeof payload?.message === 'string' && payload.message);
            const message = response.status === 401
              ? 'Your session has expired. Please sign in again.'
              : serverMessage || `Landmark search failed (HTTP ${response.status}). Please try again.`;
            throw new Error(message);
          }
          if (searchSequenceRef.current[index] !== sequence) return;
          update(index, {
            results: Array.isArray(payload.results) ? payload.results : [],
            searched: true,
          });
        } catch (cause) {
          if (searchSequenceRef.current[index] === sequence) {
            setError(cause instanceof Error ? cause.message : 'Landmark search is unavailable.');
          }
        } finally {
          if (searchSequenceRef.current[index] === sequence) {
            update(index, { loading: false });
          }
        }
      }, 450);
    });

    return () => {
      timers.forEach(timer => {
        if (timer) clearTimeout(timer);
      });
      searchSequenceRef.current = searchSequenceRef.current.map(value => value + 1);
    };
    // queryKey captures only the three input values; other slot state changes
    // (loading/results/selection) must not restart the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, open]);

  useEffect(() => {
    if (!open) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListeningIndex(null);
    }
  }, [open]);

  useEffect(() => () => {
    recognitionRef.current?.stop();
  }, []);

  const changeQuery = (index: number, query: string) => {
    searchSequenceRef.current[index] += 1;
    setError('');
    update(index, { query, results: [], selected: null, loading: false, searched: false });
  };

  const speak = (index: number) => {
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
      setError('Voice input is not supported in this browser. You can type the landmark name instead.');
      return;
    }

    const recognition = new Recognition();
    recognition.lang = language === 'Hindi' ? 'hi-IN' : language === 'Kannada' ? 'kn-IN' : 'en-IN';
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => {
      setListeningIndex(index);
      setError('');
    };
    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      if (transcript) changeQuery(index, transcript);
    };
    recognition.onerror = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListeningIndex(null);
        setError('Could not recognize that landmark. Please try again or type its name.');
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListeningIndex(null);
      }
    };
    recognitionRef.current = recognition;
    setError('');
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListeningIndex(null);
      setError('Voice input could not start. Please try again.');
    }
  };

  const save = async () => {
    const selected = slots.map(slot => slot.selected).filter((item): item is Match => Boolean(item));
    if (selected.length !== 3 || new Set(selected.map(item => item.id)).size !== 3) {
      setError('Choose three different landmarks to continue.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await request('/api/landmark-preferences/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landmarkIds: selected.map(item => item.id) }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.detail || payload?.error || 'Could not save your landmarks.');
      }
      recognitionRef.current?.stop();
      onComplete(selected.map(item => item.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your landmarks.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/65 p-4" role="dialog" aria-modal="true" aria-labelledby="landmark-onboarding-title">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-teal-700">One-time setup</p>
          <h2 id="landmark-onboarding-title" className="mt-2 text-2xl font-bold text-slate-900">Tell BolChaal three landmarks you know</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Speak or type the names of three nearby places you recognize. Choose the correct match for each one so directions can use familiar references.</p>
        </div>
        <div className="space-y-4">
          {slots.map((slot, index) => {
            const isListening = listeningIndex === index;
            const alreadySelectedIds = new Set(
              slots.filter((_, otherIndex) => otherIndex !== index)
                .map(other => other.selected?.id).filter((id): id is string => Boolean(id)),
            );
            return (
              <section key={index} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-800">Landmark {index + 1}</span>
                  {slot.selected && <span className="text-xs font-medium text-teal-700">Selected</span>}
                </div>
                <div className="flex gap-2">
                  <input
                    value={slot.query}
                    onChange={event => changeQuery(index, event.target.value)}
                    placeholder="e.g. Siddapura temple"
                    aria-label={`Landmark ${index + 1} name`}
                    aria-describedby={`landmark-status-${index}`}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
                  />
                  <button
                    type="button"
                    onClick={() => speak(index)}
                    disabled={saving}
                    className={`relative rounded-xl border px-3 text-slate-700 transition-colors disabled:opacity-50 ${isListening ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-300 hover:bg-slate-50'}`}
                    aria-label={isListening ? `Stop listening for landmark ${index + 1}` : `Speak landmark ${index + 1}`}
                    aria-pressed={isListening}
                    title={isListening ? 'Listening' : 'Speak'}
                  >
                    <span aria-hidden="true" className="text-lg">🎙️</span>
                    {isListening && <span className="absolute -right-1 -top-1 h-3 w-3 animate-ping rounded-full bg-rose-500" />}
                  </button>
                </div>
                <div id={`landmark-status-${index}`} aria-live="polite" className="mt-2 min-h-5 text-xs">
                  {isListening && (
                    <span className="inline-flex items-center gap-2 font-semibold text-rose-700">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                      Listening… speak now
                    </span>
                  )}
                  {!isListening && slot.loading && <span className="text-slate-500">Searching landmarks…</span>}
                  {!isListening && !slot.loading && slot.selected && (
                    <span className="text-teal-800">Using: <strong>{slot.selected.name}</strong></span>
                  )}
                  {!isListening && !slot.loading && slot.searched && slot.results.length === 0 && !slot.selected && (
                    <span className="text-slate-500">No matching landmarks found. Try another name.</span>
                  )}
                </div>
                {slot.results.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {slot.results.map(result => {
                      const alreadySelected = alreadySelectedIds.has(result.id);
                      return (
                        <li key={result.id}>
                          <button
                            type="button"
                            disabled={alreadySelected}
                            onClick={() => {
                              searchSequenceRef.current[index] += 1;
                              update(index, {
                                selected: result,
                                query: result.name,
                                results: [],
                                loading: false,
                                searched: false,
                              });
                            }}
                            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-40"
                          >
                            <span>
                              <strong className="block text-slate-900">{result.name}</strong>
                              <span className="text-xs text-slate-500">{result.category || 'Landmark'}{alreadySelected ? ' · already selected' : ''}</span>
                            </span>
                            <span className="text-xs font-semibold text-teal-700">{alreadySelected ? 'Added' : 'Choose'}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-5 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{slots.filter(slot => slot.selected).length} of 3 selected</p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || slots.some(slot => !slot.selected) || new Set(slots.map(slot => slot.selected?.id).filter(Boolean)).size !== 3}
            className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save and continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
