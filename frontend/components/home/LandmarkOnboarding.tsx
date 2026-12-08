'use client';

import { useRef, useState } from 'react';

type Match = { id: string; name: string; category?: string | null };
type Slot = { query: string; results: Match[]; selected: Match | null; loading: boolean };
type SpeechRecognitionLike = {
  lang: string;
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

const emptySlot = (): Slot => ({ query: '', results: [], selected: null, loading: false });

export default function LandmarkOnboarding({ open, language, request, onComplete }: Props) {
  const [slots, setSlots] = useState<Slot[]>([emptySlot(), emptySlot(), emptySlot()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const update = (index: number, patch: Partial<Slot>) => {
    setSlots(current => current.map((slot, i) => i === index ? { ...slot, ...patch } : slot));
  };

  const search = async (index: number) => {
    const query = slots[index].query.trim();
    if (query.length < 2) {
      setError('Say or enter at least two characters.');
      return;
    }
    setError('');
    update(index, { loading: true, results: [], selected: null });
    try {
      const response = await request(`/api/landmark-preferences/search?q=${encodeURIComponent(query)}`);
      if (!response.ok) throw new Error('Landmark search is unavailable. Please try again.');
      const payload = await response.json();
      update(index, { results: Array.isArray(payload.results) ? payload.results : [] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Landmark search is unavailable.');
    } finally {
      update(index, { loading: false });
    }
  };

  const speak = (index: number) => {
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
    recognition.onresult = event => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() || '';
      if (transcript) update(index, { query: transcript, results: [], selected: null });
    };
    recognition.onerror = () => setError('Could not recognize that landmark. Please try again or type its name.');
    recognition.onend = () => { recognitionRef.current = null; };
    recognitionRef.current = recognition;
    setError('');
    try { recognition.start(); } catch { setError('Voice input could not start. Please try again.'); }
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
          {slots.map((slot, index) => (
            <section key={index} className="rounded-2xl border border-slate-200 p-3 sm:p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-800">Landmark {index + 1}</span>
                {slot.selected && <span className="text-xs font-medium text-teal-700">Selected</span>}
              </div>
              <div className="flex gap-2">
                <input
                  value={slot.query}
                  onChange={event => update(index, { query: event.target.value, results: [], selected: null })}
                  onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search(index); } }}
                  placeholder="e.g. Siddapura temple"
                  aria-label={`Landmark ${index + 1} name`}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
                />
                <button type="button" onClick={() => speak(index)} className="rounded-xl border border-slate-300 px-3 text-slate-700 hover:bg-slate-50" aria-label={`Speak landmark ${index + 1}`} title="Speak">
                  <span aria-hidden="true">🎙️</span>
                </button>
                <button type="button" onClick={() => void search(index)} disabled={slot.loading || slot.query.trim().length < 2} className="rounded-xl bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-40">
                  {slot.loading ? '…' : 'Find'}
                </button>
              </div>
              {slot.selected && <p className="mt-2 text-sm text-teal-800">Using: <strong>{slot.selected.name}</strong></p>}
              {slot.results.length > 0 && (
                <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {slot.results.map(result => {
                    const alreadySelected = slots.some((other, otherIndex) => otherIndex !== index && other.selected?.id === result.id);
                    return (
                      <li key={result.id}>
                        <button type="button" disabled={alreadySelected} onClick={() => update(index, { selected: result, query: result.name, results: [] })} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-40">
                          <span><strong className="block text-slate-900">{result.name}</strong><span className="text-xs text-slate-500">{result.category || 'Landmark'}{alreadySelected ? ' · already selected' : ''}</span></span>
                          <span className="text-xs font-semibold text-teal-700">{alreadySelected ? 'Added' : 'Choose'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-5 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{slots.filter(slot => slot.selected).length} of 3 selected</p>
          <button type="button" onClick={() => void save()} disabled={saving || slots.some(slot => !slot.selected) || new Set(slots.map(slot => slot.selected?.id).filter(Boolean)).size !== 3} className="rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-40">
            {saving ? 'Saving…' : 'Save and continue'}
          </button>
        </div>
      </div>
    </div>
  );
}
