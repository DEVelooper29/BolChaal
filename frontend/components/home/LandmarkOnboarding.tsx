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
  speak: (text: string, language?: string) => void;
  onComplete: (ids: string[]) => void;
};

const emptySlot = (): Slot => ({
  query: '',
  results: [],
  selected: null,
  loading: false,
  searched: false,
});

function spokenMatch(transcript: string, results: Match[]): Match | null {
  const phrase = transcript.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const numbers: Record<string, number> = {
    one: 0, first: 0, two: 1, second: 1, three: 2, third: 2,
    '1': 0, '2': 1, '3': 2, 'पहला': 0, 'एक': 0, 'दूसरा': 1, 'दो': 1,
    'तीसरा': 2, 'तीन': 2, 'ಒಂದು': 0, 'ಎರಡು': 1, 'ಮೂರು': 2,
  };
  const normalizedChoice = phrase
    .replace(/^(?:please\s+)?(?:choose|select|pick)\s+/, '')
    .replace(/^(?:option|number)\s+/, '');
  const number = numbers[normalizedChoice];
  if (number !== undefined && results[number]) return results[number];
  return results.find(item => {
    const name = item.name.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    return name && (phrase === name || phrase.includes(name) || name.includes(phrase));
  }) ?? null;
}

export default function LandmarkOnboarding({ open, language, request, speak, onComplete }: Props) {
  const [slots, setSlots] = useState<Slot[]>([emptySlot(), emptySlot(), emptySlot()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listeningIndex, setListeningIndex] = useState<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const requestRef = useRef(request);
  const speakRef = useRef(speak);
  const slotsRef = useRef(slots);
  const introSpokenRef = useRef(false);
  const searchSequenceRef = useRef([0, 0, 0]);

  requestRef.current = request;
  speakRef.current = speak;
  slotsRef.current = slots;

  useEffect(() => {
    if (!open) {
      introSpokenRef.current = false;
      return;
    }
    if (!introSpokenRef.current) {
      introSpokenRef.current = true;
      speakRef.current(
        'Let us set up your familiar landmarks. I will guide you through three places you know nearby. Speak each place name or type it. I will read the matching places aloud. Then say one, two, or three, or say the place name, to choose the correct match. You can also tap a result. Let us start with your first landmark.',
        language,
      );
    }
  }, [open, language]);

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
        speakRef.current(`Searching for ${query}.`, language);
        try {
          const response = await requestRef.current(
            `/api/landmark-preferences/search?q=${encodeURIComponent(query)}`,
          );
          const payload = await response.json().catch(() => null);
          if (!response.ok) {
            throw new Error(payload?.detail || payload?.error || (response.status === 401
              ? 'Your session has expired. Please sign in again.'
              : `Landmark search failed with status ${response.status}.`));
          }
          if (searchSequenceRef.current[index] !== sequence) return;
          const results: Match[] = Array.isArray(payload?.results) ? payload.results : [];
          update(index, { results, searched: true });
          if (results.length) {
            const options = results.slice(0, 3).map((item, i) => `Option ${i + 1}: ${item.name}${item.category ? `, category ${item.category}` : ''}.`).join(' ');
            speakRef.current(`I found ${results.length} matching places. ${options} Say one, two, or three, or say the place name, to choose.`, language);
          } else {
            speakRef.current(`I could not find ${query}. Please try another name.`, language);
          }
        } catch (cause) {
          if (searchSequenceRef.current[index] === sequence) {
            const message = cause instanceof Error ? cause.message : 'Landmark search is unavailable.';
            setError(message);
            speakRef.current(message, language);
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

  const chooseResult = (index: number, result: Match) => {
    const duplicate = slotsRef.current.some((slot, other) => other !== index && slot.selected?.id === result.id);
    if (duplicate) {
      const message = 'You have already selected that landmark. Choose a different place.';
      setError(message);
      speakRef.current(message, language);
      return;
    }
    searchSequenceRef.current[index] += 1;
    update(index, { selected: result, query: result.name, results: [], loading: false, searched: false });
    speakRef.current(`Selected ${result.name}. ${index < 2 ? `Now tell me your landmark number ${index + 2}.` : 'You have selected all three landmarks. Press save and continue.'}`, language);
  };

  const startVoiceInput = (index: number, mode: 'query' | 'choose' = 'query') => {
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
      const message = 'Voice input is not supported in this browser. You can type the landmark name or tap a result instead.';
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
    };
    recognition.onresult = event => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript?.trim() || '';
      if (!transcript) return;
      if (mode === 'choose') {
        const match = spokenMatch(transcript, slotsRef.current[index].results);
        if (match) chooseResult(index, match);
        else {
          const message = `I heard ${transcript}, but could not match it to an option. Say one, two, or three, or say the place name.`;
          setError(message);
          speakRef.current(message, language);
        }
      } else {
        changeQuery(index, transcript);
      }
    };
    recognition.onerror = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        setListeningIndex(null);
        const message = 'I could not recognize that. Please try speaking again, or type the landmark name.';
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
    setError('');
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
    const selected = slots.map(slot => slot.selected).filter((item): item is Match => Boolean(item));
    if (selected.length !== 3 || new Set(selected.map(item => item.id)).size !== 3) {
      const message = 'Choose three different landmarks to continue.';
      setError(message);
      speakRef.current(message, language);
      return;
    }
    setSaving(true);
    setError('');
    speakRef.current('Saving your three familiar landmarks.', language);
    try {
      const response = await request('/api/landmark-preferences/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landmarkIds: selected.map(item => item.id) }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.detail || payload?.error || 'Could not save your landmarks.');
      recognitionRef.current?.stop();
      speakRef.current('Your familiar landmarks are saved. BolChaal will use these places to make your directions easier to follow.', language);
      onComplete(selected.map(item => item.id));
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
                    onClick={() => startVoiceInput(index)}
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
                    <li className="border-b border-slate-100 px-3 py-2 text-xs font-medium text-teal-800" key="voice-choice">
                      <button type="button" onClick={() => startVoiceInput(index, 'choose')} disabled={saving} className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-2">
                        Choose by voice
                      </button>
                      <span className="ml-2">Say the option number or place name.</span>
                    </li>
                    {slot.results.map(result => {
                      const alreadySelected = alreadySelectedIds.has(result.id);
                      return (
                        <li key={result.id}>
                          <button
                            type="button"
                            disabled={alreadySelected}
                            onClick={() => chooseResult(index, result)}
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
