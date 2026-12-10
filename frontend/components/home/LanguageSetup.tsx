'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Languages } from 'lucide-react';
import type { UiLanguage } from '@/lib/i18n';
import { uiMessage, uiText } from '@/lib/i18n';

export default function LanguageSetup({ open, onSelect }: {
  open: boolean;
  onSelect: (language: UiLanguage) => Promise<void>;
}) {
  const [selected, setSelected] = useState<UiLanguage | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [mounted, setMounted] = useState(false);
  const firstOption = useRef<HTMLButtonElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);

  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setError('');
    setSaving(false);
    firstOption.current?.focus();
  }, [open, mounted]);

  const continueSetup = async () => {
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    try {
      await onSelect(selected);
    } catch (cause) {
      setError(uiMessage(selected, cause instanceof Error ? cause.message : 'We could not save your language. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[150] grid place-items-center bg-white p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="language-setup-title"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
        }
        if (event.key === 'Tab') {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <section className="w-full max-w-lg rounded-[2rem] border border-slate-200 bg-white p-7 shadow-2xl sm:p-9">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-teal-50 text-teal-800">
          <Languages size={27} aria-hidden="true" />
        </div>
        <div className="mt-6 text-center">
          <h1 id="language-setup-title" className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            {selected ? uiText(selected, 'Choose your language') : 'Choose your language · अपनी भाषा चुनें'}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            {selected
              ? uiText(selected, 'Choose the language you want BolChaal to use.')
              : 'Choose the language you want BolChaal to use. · BolChaal के लिए अपनी पसंद की भाषा चुनें।'}
          </p>
        </div>

        <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(['English', 'Hindi'] as const).map(language => (
            <button
              key={language}
              ref={language === 'English' ? firstOption : undefined}
              type="button"
              disabled={saving}
              aria-pressed={selected === language}
              onClick={() => { setSelected(language); setError(''); }}
              className={`relative flex min-h-24 items-center justify-center rounded-2xl border px-5 py-5 text-lg font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-200 ${selected === language ? 'border-teal-700 bg-teal-50 text-teal-900 ring-2 ring-teal-600' : 'border-slate-200 bg-white text-slate-800 hover:border-teal-400 hover:bg-teal-50/50'}`}
            >
              {language === 'English' ? 'English' : 'हिन्दी'}
              {selected === language && <Check className="absolute right-4 top-4 text-teal-700" size={19} aria-hidden="true" />}
            </button>
          ))}
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-700">{uiMessage(selected ?? 'English', error)}</p>}

        <button
          ref={continueButton}
          type="button"
          onClick={() => void continueSetup()}
          disabled={!selected || saving}
          className="mt-6 w-full rounded-xl bg-teal-800 px-6 py-4 text-sm font-bold text-white shadow-lg shadow-teal-800/15 transition hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? (selected ? uiText(selected, 'Saving your preference…') : 'Saving…') : selected ? uiText(selected, 'Continue') : 'Continue · आगे बढ़ें'}
        </button>
      </section>
    </div>,
    document.body,
  );
}
