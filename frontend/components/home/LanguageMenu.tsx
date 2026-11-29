'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { FALLBACK_LANGUAGES, type LanguageOption } from '@/lib/languages';

export default function LanguageMenu({
  value,
  onChange,
  languages = FALLBACK_LANGUAGES,
}: {
  value: string;
  onChange(value: string): void;
  languages?: LanguageOption[];
}) {
  const available = languages.filter(item => item.enabled);
  const plannedCount = languages.filter(item => !item.enabled).length;
  const options = available.length ? available : FALLBACK_LANGUAGES;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const optionButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const selected = Math.max(0, options.findIndex(item => item.value === value));
  const current = options[selected];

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
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    if (!open) { setOpen(true); return; }
    const index = optionButtons.current.findIndex(button => button === document.activeElement);
    const count = options.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 :
      (Math.max(0,index) + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
    optionButtons.current[next]?.focus();
  };

  return <div ref={root} className="voice-language language-menu" onKeyDown={keyboard}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} id="language" type="button" className="language-trigger" aria-label={'Conversation language: ' + current.value}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(previous => !previous)}>
      <Languages size={13} aria-hidden="true"/><span lang={current.locale}>{current.nativeName}</span><ChevronDown size={12} className="language-chevron" aria-hidden="true"/>
    </button>
    {open && <div id={menuId} role="menu" aria-label="Conversation language" className="language-options">
      <div className="language-menu-caption" aria-hidden="true">Available now</div>
      {options.map((item,index) => <button type="button" key={item.code} ref={node => { optionButtons.current[index] = node; }}
        role="menuitemradio" aria-checked={item.value === value} tabIndex={index === selected ? 0 : -1} onClick={() => choose(item.value)}>
        <span className="language-option-copy"><strong lang={item.locale}>{item.nativeName}</strong>{item.nativeName !== item.value && <small>{item.value}</small>}</span>
        {item.value === value && <Check size={15} aria-hidden="true"/>}
      </button>)}
      {plannedCount > 0 && <div className="language-menu-footer" role="note">
        {plannedCount} more Indian languages are in the rollout list and will appear here as their voice and navigation support is validated.
      </div>}
    </div>}
  </div>;
}
