'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { FALLBACK_LANGUAGES, type LanguageOption } from '@/lib/languages';

const AUTO_OPTION = {
  value: 'Auto-detect',
  code: 'auto',
  nativeName: 'Auto-detect',
  locale: 'en-IN',
};

export default function LanguageMenu({
  value,
  onChange,
  languages = FALLBACK_LANGUAGES,
}: {
  value: string;
  onChange(value: string): void;
  languages?: LanguageOption[];
}) {
  const catalogue = languages.length ? languages : FALLBACK_LANGUAGES;
  const available = catalogue.filter(item => item.enabled);
  const comingSoon = catalogue.filter(item => !item.enabled);
  const selectable = [AUTO_OPTION, ...available];
  const selected = Math.max(0, selectable.findIndex(item => item.value === value));
  const current = selectable[selected] ?? AUTO_OPTION;

  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const optionButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    optionButtons.current[selected]?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, selected]);

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (next: string) => { onChange(next); close(); };

  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }

    const activeIndex = optionButtons.current.findIndex(button => button === document.activeElement);
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? selectable.length - 1
        : (Math.max(0, activeIndex) + (event.key === 'ArrowDown' ? 1 : -1) + selectable.length) % selectable.length;
    optionButtons.current[next]?.focus();
  };

  return <div
    ref={root}
    className="voice-language language-menu"
    onKeyDown={keyboard}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
  >
    <button
      ref={trigger}
      id="language"
      type="button"
      className="language-trigger"
      aria-label={'Conversation language: ' + current.value}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      title={value === 'Auto-detect' ? 'Automatically detect each voice command' : 'Manual language override'}
      onClick={() => setOpen(previous => !previous)}
    >
      <Languages size={13} aria-hidden="true" />
      <span>{current.nativeName}</span>
      <ChevronDown size={12} className="language-chevron" aria-hidden="true" />
    </button>

    {open && <div
      id={menuId}
      role="menu"
      aria-label="Conversation language"
      className="language-options"
      style={{ width: '230px', maxHeight: 'min(360px, 70vh)', overflowY: 'auto' }}
    >
      <div className="language-menu-caption" aria-hidden="true">Language mode</div>
      <button
        type="button"
        ref={node => { optionButtons.current[0] = node; }}
        role="menuitemradio"
        aria-checked={value === AUTO_OPTION.value}
        tabIndex={selected === 0 ? 0 : -1}
        onClick={() => choose(AUTO_OPTION.value)}
      >
        <span className="language-option-copy">
          <strong>Auto-detect</strong>
          <small>Detect the language of each command</small>
        </span>
        {value === AUTO_OPTION.value && <Check size={15} aria-hidden="true" />}
      </button>

      <div className="language-menu-caption" aria-hidden="true">Manual override</div>
      {available.map((item, index) => (
        <button
          type="button"
          key={item.code}
          ref={node => { optionButtons.current[index + 1] = node; }}
          role="menuitemradio"
          aria-checked={item.value === value}
          tabIndex={selected === index + 1 ? 0 : -1}
          onClick={() => choose(item.value)}
        >
          <span className="language-option-copy">
            <strong lang={item.locale}>{item.nativeName}</strong>
            {item.nativeName !== item.value && <small>{item.value}</small>}
          </span>
          {item.value === value && <Check size={15} aria-hidden="true" />}
        </button>
      ))}

      {comingSoon.length > 0 && <>
        <div className="language-menu-caption" aria-hidden="true">Coming soon</div>
        {comingSoon.map(item => (
          <button
            type="button"
            key={item.code}
            role="menuitemradio"
            aria-checked="false"
            aria-disabled="true"
            disabled
            tabIndex={-1}
            style={{ opacity: 0.62, cursor: 'not-allowed' }}
          >
            <span className="language-option-copy">
              <strong lang={item.locale}>{item.nativeName}</strong>
              {item.nativeName !== item.value && <small>{item.value}</small>}
            </span>
            <small>Coming soon</small>
          </button>
        ))}
      </>}
    </div>}
  </div>;
}
