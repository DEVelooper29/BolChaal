'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';

export const CONVERSATION_LANGUAGES = [
  { value: 'English', label: 'English', locale: 'en' },
  { value: 'Hindi', label: 'हिन्दी', locale: 'hi' },
  { value: 'Kannada', label: 'ಕನ್ನಡ', locale: 'kn' },
] as const;

export default function LanguageMenu({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const selected = Math.max(0, CONVERSATION_LANGUAGES.findIndex(item => item.value === value));
  const current = CONVERSATION_LANGUAGES[selected];

  useEffect(() => {
    if (!open) return;
    options.current[selected]?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, selected]);

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (next: string) => { onChange(next); close(); };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    if (!open) { setOpen(true); return; }
    const index = options.current.findIndex(button => button === document.activeElement);
    const count = CONVERSATION_LANGUAGES.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 :
      (Math.max(0,index) + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
    options.current[next]?.focus();
  };
  return <div ref={root} className="voice-language language-menu" onKeyDown={keyboard}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} id="language" type="button" className="language-trigger" aria-label={'Conversation language: ' + current.value}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(previous => !previous)}>
      <Languages size={13} aria-hidden="true"/><span lang={current.locale}>{current.label}</span><ChevronDown size={12} className="language-chevron" aria-hidden="true"/>
    </button>
    {open && <div id={menuId} role="menu" aria-label="Conversation language" className="language-options">
      <div className="language-menu-caption" aria-hidden="true">Conversation language</div>
      {CONVERSATION_LANGUAGES.map((item,index) => <button type="button" key={item.value} ref={node => { options.current[index] = node; }}
        role="menuitemradio" aria-checked={index === selected} tabIndex={index === selected ? 0 : -1} onClick={() => choose(item.value)}>
        <span className="language-option-copy"><strong lang={item.locale}>{item.label}</strong>{item.locale !== 'en' && <small>{item.value}</small>}</span>
        {index === selected && <Check size={15} aria-hidden="true"/>}
      </button>)}
    </div>}
  </div>;
}
