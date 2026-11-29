'use client';
import { useEffect, useRef } from 'react';
import { ChevronRight, LocateFixed, MapPin, Sparkles, X } from 'lucide-react';
import type { AgentResponse } from '@/types';

type Props = {
  open: boolean; needsLocation: boolean; choices: AgentResponse['choices'];
  reply: string; error: string; busy: boolean; demoSelected: boolean;
  onDismiss(): void; onLocation(): void; onDemo(): void; onChoice(id: string): void;
};

export default function MobileChoiceSheet({ open, needsLocation, choices, reply, error, busy, demoSelected, onDismiss, onLocation, onDemo, onChoice }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    else if (!open && node.open) node.close();
    return () => { if (node.open) node.close(); };
  }, [open]);
  return <dialog id="mobile-agent-sheet" ref={dialog} className="mobile-choice-sheet" aria-labelledby="mobile-choice-heading"
    onCancel={event => { event.preventDefault(); onDismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}>
    <div className="mobile-choice-inner">
      <div className="mobile-sheet-handle" aria-hidden="true"/>
      <header className="mobile-sheet-header">
        <span className="mobile-sheet-icon"><Sparkles size={21} aria-hidden="true"/></span>
        <div><p>BOLCHAAL ASSISTANT</p><h2 id="mobile-choice-heading">{needsLocation ? 'Where are you starting from?' : 'Which place did you mean?'}</h2></div>
        <button type="button" className="mobile-sheet-close" aria-label="Close assistant options" onClick={onDismiss}><X size={20}/></button>
      </header>
      {reply && <p className="mobile-sheet-reply">{reply}</p>}
      {error && <p role="alert" className="mobile-sheet-error">{error}</p>}
      {needsLocation && <div className="mobile-sheet-options">
        <button type="button" disabled={busy} onClick={onLocation} className="mobile-sheet-option mobile-sheet-primary"><LocateFixed size={22}/><span><strong>Use current location</strong><small>Find places near you using GPS</small></span><ChevronRight size={19}/></button>
        <button type="button" disabled={busy || demoSelected} onClick={onDemo} className="mobile-sheet-option"><MapPin size={22}/><span><strong>{demoSelected ? 'Siddapura selected' : 'Use Siddapura demo'}</strong><small>Explore without live GPS</small></span><ChevronRight size={19}/></button>
      </div>}
      {choices.length > 0 && <div className="mobile-sheet-options">
        {needsLocation && <p className="mobile-sheet-caption">Matching places</p>}
        {choices.map(choice => <button type="button" className="mobile-sheet-option" key={choice.id} disabled={busy} onClick={() => onChoice(choice.id)}>
          <MapPin size={21} aria-hidden="true"/><span><strong>{choice.name}</strong>{choice.nearby?.length ? <small>Near {choice.nearby.slice(0, 2).map(item => item.name).join(', ')}</small> : choice.address ? <small>{choice.address}</small> : null}</span><ChevronRight size={19} aria-hidden="true"/>
        </button>)}
      </div>}
      {busy && <p className="mobile-sheet-caption" role="status">Processing your response…</p>}
      <button type="button" className="mobile-sheet-alternative" onClick={onDismiss}>Answer using voice or text instead</button>
    </div>
  </dialog>;
}
