'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, AudioLines, Check, Keyboard, MapPin, Mic, Navigation, Route, Terminal, X } from 'lucide-react';
import { DEMO_DESTINATION_EXAMPLE } from '@/lib/navigation/demoLocation';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

const STORAGE_KEY = 'bolchaal-onboarding-v1';
type Step = 'welcome' | 'location' | 'speak' | 'type' | 'developer' | 'landmarks' | 'start' | 'navigation';
type Rect = { x: number; y: number; w: number; h: number };
const introductorySteps: Step[] = ['welcome','location','speak','type'];
const content = {
  welcome: { title: 'Meet BolChaal.', description: 'Your voice-first navigation companion. Discover places and find your way using familiar local landmarks.', Icon: AudioLines },
  location: { title: 'Every journey starts somewhere.', description: 'Choose your real location or explore from our demo starting point.', Icon: MapPin },
  speak: { title: 'Your voice is your compass.', description: 'Tap the microphone and speak naturally. Your spoken language is detected automatically. Tap again to stop recording.', Icon: Mic },
  type: { title: 'Prefer typing?', description: 'Type your request just as you would say it. Try this example and press the send arrow.', Icon: Keyboard },
  developer: { title: 'Explore the developer tools.', description: 'Open Dev tools in the top-right corner to preview a preset route without GPS or voice input. Once navigating, use the same panel to experiment with the 3D experience.', Icon: Terminal },
  landmarks: { title: 'Find your way through familiar places.', description: 'Open Route landmarks to explore local reference points along your journey.', Icon: Route },
  start: { title: 'Ready to go?', description: 'Start navigation, or try a simulated journey without moving from your seat.', Icon: Navigation },
  navigation: { title: 'Experience the journey.', description: 'Follow your route in 3D. The voice companion is available throughout your journey.', Icon: Navigation },
};
function readProgress(): string | null { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } }
function saveProgress(value: string) { try { localStorage.setItem(STORAGE_KEY,value); } catch {} }
function getTarget(step: Step, simulation: boolean, developerOpen: boolean) {
  if (step === 'developer' && developerOpen) return document.querySelector<HTMLElement>('.home-layout .floating-dev-panel:not([hidden])') ?? document.querySelector<HTMLElement>('[data-tour="developer"]');
  const id = step === 'navigation' ? (simulation ? 'navigation-dev' : 'navigation-voice') : step;
  return document.querySelector<HTMLElement>('[data-tour="' + id + '"]');
}
export default function OnboardingTour({ suspended = false, replay, phase, routeReady, locationReady, demoLocation, simulation, busy, developerEnabled = false, developerOpen = false, onOpenDeveloper, onDemoLocation, onExample, onRevealHomePanel }: {
  suspended?: boolean; replay: number; phase: string; routeReady: boolean; locationReady: boolean; demoLocation: boolean; simulation: boolean; busy: boolean;
  developerEnabled?: boolean; developerOpen?: boolean; onOpenDeveloper?(): void;
  onDemoLocation(): void; onExample(text: string): void; onRevealHomePanel?(): void;
}) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const text = (value: string) => uiText(lang, value);
  const [mounted,setMounted] = useState(false);
  const [step,setStep] = useState<Step | null>(null);
  const [rect,setRect] = useState<Rect | null>(null);
  const [viewport,setViewport] = useState({w:0,h:0});
  const [cardHeight,setCardHeight] = useState(300);
  const card = useRef<HTMLElement>(null);
  const lastReplay = useRef(0);
  // Old versions persisted a waiting route-triggered tour. Treat that as completed.
  // Persist the first impression immediately so refreshes and requests never restart it.
  const initialized = useRef(false);
  useEffect(() => {
    if (suspended || initialized.current) return;
    initialized.current = true;
    setMounted(true);
    if (readProgress() === null) setStep('welcome');
    saveProgress('done');
  },[suspended]);
  useEffect(() => { if (replay !== lastReplay.current) { lastReplay.current = replay; saveProgress('done'); setStep('welcome'); } },[replay]);
  // Only an already-open tour may transition to a navigation tip.
  useEffect(() => {
    if (step && phase === 'entering') setStep('navigation');
    else if (step === 'navigation' && phase === 'home') setStep(null);
  },[phase,step]);
  const order: Step[] = [...introductorySteps, ...(developerEnabled ? ['developer' as const] : []), ...(routeReady ? ['landmarks' as const,'start' as const] : [])];
  useEffect(() => { if ((step === 'landmarks' || step === 'start') && !routeReady && phase === 'home') setStep(null); },[step,routeReady,phase]);
  const finish = () => { saveProgress('done'); setStep(null); };
  const visible = !suspended && mounted && step !== null && (step === 'navigation' ? phase === 'navigating' : phase === 'home');
  useEffect(() => { if (!visible) return; const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { saveProgress('done'); setStep(null); } }; window.addEventListener('keydown',key); return () => window.removeEventListener('keydown',key); },[visible]);
  useLayoutEffect(() => {
    if (!visible || !step) return;
    const revealPanel = phase === 'home' && Boolean(onRevealHomePanel) && window.matchMedia('(max-width: 1023px)').matches && ['location', 'speak', 'type', 'landmarks', 'start'].includes(step);
    if (revealPanel) onRevealHomePanel?.();
    const target = getTarget(step,simulation,developerOpen);
    target?.scrollIntoView?.({ block:'nearest', inline:'nearest', behavior:'instant' });
    // The mobile panel may have been collapsed when this guide step opened.
    const revealFrame = revealPanel ? requestAnimationFrame(() => target?.scrollIntoView?.({ block:'nearest', inline:'nearest', behavior:'instant' })) : 0;
    let frame = 0;
    const measure = () => {
      const w=window.innerWidth,h=window.innerHeight;
      setViewport(old=>old.w===w&&old.h===h?old:{w,h});
      const b=target?.getBoundingClientRect();
      const next=b && b.width && b.height ? {x:Math.max(0,b.left-6),y:Math.max(0,b.top-6),w:Math.max(0,Math.min(w,b.right+6)-Math.max(0,b.left-6)),h:Math.max(0,Math.min(h,b.bottom+6)-Math.max(0,b.top-6))} : null;
      setRect(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);
      if(card.current) setCardHeight(card.current.getBoundingClientRect().height);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame=requestAnimationFrame(measure); };
    measure();
    window.addEventListener('resize',schedule); window.addEventListener('scroll',schedule,true);
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(schedule):null;
    if(target) observer?.observe(target); if(card.current) observer?.observe(card.current);
    return ()=>{cancelAnimationFrame(frame);cancelAnimationFrame(revealFrame);observer?.disconnect();window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);};
  },[visible,step,simulation,locationReady,demoLocation,routeReady,developerOpen,phase,onRevealHomePanel]);
  if (!visible || !step) return null;
  const item=content[step], Icon=item.Icon;
  const title = text(item.title);
  const description = text(step==='navigation'&&simulation ? 'Open Dev tools to switch between walking, cycling, driving and fast driving, or adjust playback speed.' : item.description);
  const index=step==='navigation'?order.length:order.indexOf(step);
  const lastStep = step === 'navigation' || index >= order.length - 1;
  const next=()=>{ if(lastStep){finish();return;} setStep(order[index+1]); };
  const back=()=>{if(index>0)setStep(order[Math.min(index-1,order.length-1)]);};
  const width=Math.min(350,viewport.w-24);
  const height=Math.min(cardHeight,viewport.h-24);
  const gap=18;
  let left=(viewport.w-width)/2,top=(viewport.h-height)/2;
  if(rect && rect.w>0 && rect.h>0){
    if(rect.x+rect.w+gap+width<=viewport.w-12){left=rect.x+rect.w+gap;top=rect.y;}
    else if(rect.x-gap-width>=12){left=rect.x-gap-width;top=rect.y;}
    else if(rect.y+rect.h+gap+height<=viewport.h-12){top=rect.y+rect.h+gap;}
    else if(rect.y-gap-height>=12){top=rect.y-gap-height;}
    else {top=rect.y>viewport.h/2?12:viewport.h-height-12;}
  }
  left=Math.max(12,Math.min(viewport.w-width-12,left));top=Math.max(12,Math.min(viewport.h-height-12,top));
  const cutout=rect && rect.w>0 && rect.h>0 ? rect : null;
  const shade=(x:number,y:number,w:number,h:number,key:string)=><div key={key} className="tour-shade" style={{left:x,top:y,width:Math.max(0,w),height:Math.max(0,h)}}/>;
  return createPortal(<div className="onboarding-tour" data-step={step}>
    {cutout ? <>{shade(0,0,viewport.w,cutout.y,'top')}{shade(0,cutout.y,cutout.x,cutout.h,'left')}{shade(cutout.x+cutout.w,cutout.y,viewport.w-cutout.x-cutout.w,cutout.h,'right')}{shade(0,cutout.y+cutout.h,viewport.w,viewport.h-cutout.y-cutout.h,'bottom')}<div className="tour-spotlight" style={{left:cutout.x,top:cutout.y,width:cutout.w,height:cutout.h}}/></> : shade(0,0,viewport.w,viewport.h,'all')}
    <section ref={card} role="dialog" aria-label={text("BolChaal quick guide")} className="tour-card" style={{left,top,width,maxHeight:Math.max(100,viewport.h-24)}} key={undefined}>
      <div className="tour-card-header"><span className="tour-icon"><Icon size={23} aria-hidden="true"/></span><span className="tour-count">{step==='navigation'?text('BONUS TIP'):String(index+1).padStart(2,'0')+' / '+String(order.length).padStart(2,'0')}</span><button type="button" className="tour-close" aria-label={text("Skip guide")} onClick={finish}><X size={18}/></button></div>
      <div className="tour-card-copy" key={step}><h2>{title}</h2><p>{description}</p></div>
      {step==='location'&&<div className="tour-demo"><strong>{text("Trying the prototype?")}</strong><p>{text("Landmark data covers a 10 km radius around Siddapura, Bengaluru. Try our demo location without GPS permission.")}</p><button type="button" disabled={busy||demoLocation} onClick={onDemoLocation}>{demoLocation?<Check size={16}/>:<MapPin size={16}/>} {text(demoLocation?'Siddapura location set':'Use Siddapura location')}</button>{locationReady&&!demoLocation&&<small>{text('Starting location is ready.')}</small>}</div>}
      {step==='speak'&&<div className="tour-example"><Mic size={17}/><div><small>{text("TRY SAYING")}</small><strong>“{lang === 'Hindi' ? 'मुझे Brookfield Mall ले चलो' : DEMO_DESTINATION_EXAMPLE}”</strong></div></div>}
      {step==='type'&&<div className="tour-examples">{[lang === 'Hindi' ? 'मुझे Brookfield Mall ले चलो' : DEMO_DESTINATION_EXAMPLE, lang === 'Hindi' ? 'मुझे Nexus Whitefield ले चलो' : 'Find Nexus Whitefield', lang === 'Hindi' ? 'मेरे पास दवा की दुकान ढूँढो' : 'Find a pharmacy near me'].map(example=><button type="button" key={example} onClick={()=>onExample(example)} disabled={busy}><Keyboard size={14}/><span>{example}</span><ArrowRight size={14}/></button>)}</div>}
      {step==='developer'&&<div className="tour-developer"><div><Terminal size={16}/><span><b>{text("Simulation")}</b><small>{text("Preview preset routes; in navigation change avatars, speed and playback.")}</small></span></div><div><Route size={16}/><span><b>{text("Camera")}</b><small>{text("Adjust the 3D model and chase-camera perspective.")}</small></span></div><div><AudioLines size={16}/><span><b>{text("Diagnostics")}</b><small>{text("Inspect FPS, GPS accuracy and landmark coverage.")}</small></span></div>{!developerOpen&&onOpenDeveloper&&<button type="button" onClick={onOpenDeveloper}>{text("Open Dev tools")} <ArrowRight size={14}/></button>}</div>}
      {step!=='navigation'&&<div className="tour-progress" aria-label={lang === 'Hindi' ? 'चरण ' + (index + 1) + ' / ' + order.length : 'Step ' + (index+1) + ' of ' + order.length}>{order.map((s,i)=><i key={s} data-done={i<=index}/>)}</div>}
      <div className="tour-actions"><button type="button" onClick={finish} className="tour-skip">{text("Skip tour")}</button>{index>0&&step!=='navigation'&&<button type="button" onClick={back} className="tour-back">{text("Back")}</button>}<button type="button" className="tour-next" onClick={next}>{text(step==='welcome'?'Get started':lastStep?'Done':'Next')}<ArrowRight size={15}/></button></div>
      {lastStep&&!routeReady&&step!=='navigation'&&<p className="tour-hint">{text("You're ready to explore. Replay the guide anytime from the header.")}</p>}
    </section>
  </div>,document.body);
}
