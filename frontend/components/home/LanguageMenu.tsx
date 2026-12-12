'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Languages, Mic, Sparkles } from 'lucide-react';
import type { UiLanguage } from '@/lib/i18n';
import { uiText } from '@/lib/i18n';
import styles from './LanguageMenu.module.css';

type InputLanguage = 'auto' | 'en' | 'hi' | 'kn';
const choices = [
  { value: 'auto', label: 'Auto-detect', symbol: '', code: undefined },
  { value: 'en', label: 'English', symbol: 'Aa', code: 'en' },
  { value: 'hi', label: 'हिन्दी', symbol: 'अ', code: 'hi' },
  { value: 'kn', label: 'ಕನ್ನಡ', symbol: 'ಕ', code: 'kn' },
] as const;

export default function LanguageMenu({ uiLanguage, detectedLanguage, inputLanguage = 'auto', onInputLanguageChange, onOpen, disabled }: {
  uiLanguage: UiLanguage; detectedLanguage?: string | null; inputLanguage?: InputLanguage;
  onInputLanguageChange?: (value: InputLanguage) => void; onOpen?: () => void; disabled?: boolean;
}) {
  const text = (value: string) => uiText(uiLanguage, value);
  const detected = detectedLanguage === 'kn' || detectedLanguage?.toLowerCase() === 'kannada' ? 'ಕನ್ನಡ' : detectedLanguage === 'hi' || detectedLanguage?.toLowerCase() === 'hindi' ? 'हिन्दी' : detectedLanguage === 'en' || detectedLanguage?.toLowerCase() === 'english' ? 'English' : detectedLanguage;
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState<{left:number;top:number;width:number;maxHeight:number;above:boolean}|null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement|null)[]>([]);
  const menuId = useId();
  const selectedIndex = Math.max(0, choices.findIndex(item=>item.value===inputLanguage));
  const selected = choices[selectedIndex];
  const close = (restoreFocus = false) => {
    setExpanded(false);
    setPosition(null);
    if (restoreFocus) trigger.current?.focus();
  };

  useEffect(()=>{
    if (!expanded) return;
    if (disabled) { close(); return; }
    const place = () => {
      const bounds = trigger.current?.getBoundingClientRect();
      if (!bounds) return;
      const width = Math.min(238, window.innerWidth-24);
      const below = window.innerHeight-bounds.bottom-12;
      const above = bounds.top-12;
      const opensAbove = below < 245 && above > below;
      setPosition({left:Math.max(12,Math.min(bounds.right-width,window.innerWidth-width-12)),
        top:opensAbove?bounds.top-7:bounds.bottom+7,width,maxHeight:Math.max(64,(opensAbove?above:below)-7),above:opensAbove});
    };
    const outside = (event:PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !popup.current?.contains(target)) close();
    };
    place();
    window.addEventListener('resize',place);
    window.addEventListener('scroll',place,true);
    document.addEventListener('pointerdown',outside);
    return ()=>{
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
      document.removeEventListener('pointerdown',outside);
    };
  },[expanded,disabled]);

  const positioned = position !== null;
  useEffect(()=>{
    if (expanded && positioned) items.current[selectedIndex]?.focus();
  },[expanded,positioned,selectedIndex]);

  const pick = (value:InputLanguage) => {
    onInputLanguageChange?.(value);
    close(true);
  };

  return <div className={styles.root}>
    <button type="button" disabled={disabled} onClick={()=>{close();onOpen?.();}} className={styles.change} aria-label={text('Change language')} title={text('Change language')}>
      <Languages size={13} aria-hidden="true"/><span>{text('Change language')}</span><ChevronDown size={12} aria-hidden="true"/>
    </button>
    <span className={styles.preference}>{text('Assistant language')}: {uiLanguage==='Hindi'?'हिन्दी':'English'}</span>
    <div className={styles.inputRow}>
      <span>{text('Microphone')}</span>
      <button type="button" ref={trigger} disabled={disabled} className={styles.trigger}
        aria-label={text('Speech input language') + ': ' + text(selected.label)}
        aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded?menuId:undefined}
        onClick={()=>expanded?close():setExpanded(true)}
        onKeyDown={event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setExpanded(true);}else if(event.key==='Escape'){close(true);}}}>
        <Mic size={12} aria-hidden="true"/><span>{text(selected.label)}</span><ChevronDown size={12} aria-hidden="true" className={expanded?styles.rotated:undefined}/>
      </button>
    </div>
    {inputLanguage==='auto'&&detected&&<span className={styles.detected} role="status">{text('Detected')}: {detected}</span>}
    {expanded && position && createPortal(
      <div ref={popup} className={styles.popup} style={{left:position.left,top:position.top,width:position.width,maxHeight:position.maxHeight,transform:position.above?'translateY(-100%)':undefined}}
        onKeyDown={event=>{
          const index=items.current.findIndex(item=>item===document.activeElement);
          let next=-1;
          if(event.key==='ArrowDown') next=(index+1)%choices.length;
          else if(event.key==='ArrowUp') next=(index<0?choices.length-1:(index+choices.length-1)%choices.length);
          else if(event.key==='Home') next=0;
          else if(event.key==='End') next=choices.length-1;
          else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}
          else if(event.key==='Tab'){close(true);}
          if(next!==-1){event.preventDefault();items.current[next]?.focus();}
        }}>
        <div className={styles.popupTitle}>{text('Speech input language')}</div>
        <div role="menu" id={menuId} aria-label={text('Speech input language')}>
          {choices.map((item,index)=><button key={item.value} ref={element=>{items.current[index]=element;}} type="button" role="menuitemradio" aria-checked={inputLanguage===item.value} tabIndex={-1} className={styles.option} onClick={()=>pick(item.value)}>
            <span className={styles.symbol} aria-hidden="true">{item.value==='auto'?<Sparkles size={16}/>:item.symbol}</span>
            <span className={styles.optionText}><span lang={item.code}>{text(item.label)}</span>{item.value==='auto'&&<small>{text('Detect spoken language')}</small>}</span>
            {inputLanguage===item.value&&<Check className={styles.check} size={16} aria-hidden="true"/>}
          </button>)}
        </div>
      </div>,document.body)}
  </div>;
}
