'use client';

import { useUiLanguage } from '@/providers/AuthProvider';
import { uiMessage, uiText } from '@/lib/i18n';

type Props = {
  open: boolean;
  language: string;
  saving: boolean;
  error: string;
  speak?: (text: string, language?: string) => void;
  onAnswer: (helpful: boolean | null) => void;
};

export default function LandmarkFeedback({ open, saving, error, onAnswer }: Props) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/65 p-4 backdrop-blur-sm">
      <section role="dialog" aria-modal="true" aria-labelledby="landmark-feedback-title" className="w-full max-w-md overflow-hidden rounded-[2rem] bg-white shadow-2xl ring-1 ring-white/20">
        <div className="bg-gradient-to-br from-indigo-950 via-slate-900 to-teal-900 px-6 py-7 text-white">
          <div className="flex items-center justify-between">
            <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-teal-100">{text('Journey complete')}</span>
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/10 text-xl" aria-hidden="true">✦</span>
          </div>
          <h2 id="landmark-feedback-title" className="mt-5 text-2xl font-bold">{text('How was the landmark guidance?')}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-300">{text('Your feedback helps BolChaal choose more useful landmarks on your next journey.')}</p>
        </div>

        <div className="px-6 py-6">
          <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            {text('Choose the option that best describes your experience.')}
          </p>

          {error && <p role="alert" className="mt-3 rounded-xl border border-rose-100 bg-rose-50 px-3 py-2 text-sm text-rose-700"  >{uiMessage(lang, error)}</p>}

          <div className="mt-5 grid grid-cols-2 gap-3">
            <button type="button" disabled={saving} onClick={() => onAnswer(true)} className="rounded-2xl bg-teal-700 px-4 py-4 text-left text-white shadow-lg shadow-teal-700/15 transition hover:-translate-y-0.5 hover:bg-teal-800 disabled:opacity-50">
              <span className="block text-lg" aria-hidden="true">👍</span>
              <span className="mt-2 block text-sm font-bold">{text('Yes, helpful')}</span>
            </button>
            <button type="button" disabled={saving} onClick={() => onAnswer(false)} className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-left text-slate-800 transition hover:-translate-y-0.5 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50">
              <span className="block text-lg" aria-hidden="true">👎</span>
              <span className="mt-2 block text-sm font-bold">{text('No, not helpful')}</span>
            </button>
          </div>
          <button type="button" disabled={saving} onClick={() => onAnswer(null)} className="mt-3 w-full rounded-xl px-4 py-3 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50">{text('Skip feedback')}</button>
        </div>
      </section>
    </div>
  );
}
