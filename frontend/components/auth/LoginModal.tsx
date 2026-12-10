'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, X } from 'lucide-react';
import { authClient } from '@/lib/auth/client';
import { useAuth } from '@/providers/AuthProvider';
import { uiMessage, uiText } from '@/lib/i18n';

export function normalizePhone(value: string) {
  const digits = value.replace(/[\s()-]/g,'');
  if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits;
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  throw new Error('Enter a valid mobile number, including country code for non-Indian numbers.');
}

export function LoginModal() {
  const {showLogin,setShowLogin,error: configError,uiLanguage} = useAuth();
  const lang = uiLanguage ?? 'English';
  const [phone,setPhone] = useState('');
  const [sent,setSent] = useState('');
  const [otp,setOtp] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [retryAt,setRetryAt] = useState(0);
  const paneRef = useRef<HTMLDivElement>(null);
  const [position,setPosition] = useState<{x:number;y:number}|null>(null);
  useEffect(() => {
    if (!showLogin) return;
    const map = document.querySelector('.shared-map-host');
    const update = () => {
      const rect = map?.getBoundingClientRect();
      if (!rect || rect.width < 100 || rect.height < 100) {
        setPosition(null);
        return;
      }
      const left = Math.max(0, rect.left);
      const right = Math.min(window.innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      if (right <= left || bottom <= top) { setPosition(null); return; }
      const halfWidth = Math.min(210, (window.innerWidth - 32) / 2);
      setPosition({
        x: Math.max(halfWidth + 16, Math.min(window.innerWidth - halfWidth - 16, (left + right) / 2)),
        y: (top + bottom) / 2,
      });
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' && map ? new ResizeObserver(update) : null;
    if (map) observer?.observe(map);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [showLogin]);
  useEffect(() => {
    if (!showLogin) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    paneRef.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, [showLogin]);
  useEffect(() => {
    if (!showLogin) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) setShowLogin(false);
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(paneRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href]') ?? []);
      const first = controls[0], last = controls[controls.length - 1];
      if (!first || !last) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement as HTMLElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !controls.includes(document.activeElement as HTMLElement))) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener('keydown',handleKey);
    return () => window.removeEventListener('keydown',handleKey);
  }, [showLogin,busy,setShowLogin]);
  useEffect(() => {
    if (!showLogin) { setPhone(''); setSent(''); setOtp(''); setError(''); }
  }, [showLogin]);
  if (!showLogin) return null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(uiMessage(lang, e instanceof Error ? e.message : 'Sign-in failed.')); }
    finally { setBusy(false); }
  };
  return <div role="dialog" aria-modal="true" aria-label={uiText(lang, "Sign in to BolChaal")} className="auth-map-overlay">
    <div ref={paneRef} tabIndex={-1} className="auth-map-pane space-y-4" style={position ? ({ "--auth-map-x": `${position.x}px`, "--auth-map-y": `${position.y}px` } as CSSProperties) : undefined}>
      <div className="auth-map-header">
        <div className="auth-map-brand"><span className="auth-map-brand-icon"><AudioLines size={23} strokeWidth={2.25} aria-hidden="true"/></span><span className="auth-map-wordmark">BolChaal<span>.</span></span></div>
        <button type="button" disabled={busy} className="auth-map-close" onClick={()=>setShowLogin(false)} aria-label={uiText(lang, "Close sign-in")}><X size={18} aria-hidden="true"/></button>
      </div>
      <h1 className="auth-map-title">{uiText(lang, "Speak your way there.")}</h1>
      <p className="auth-map-copy">{uiText(lang, "Sign in to your BolChaal account. You can also continue as a guest.")}</p>
      <button disabled={busy || !!configError} className="auth-map-google w-full rounded-xl border p-3 font-semibold" onClick={()=>void run(async()=>{
        const {error} = await authClient().auth.signInWithOAuth({provider:'google', options:{redirectTo:window.location.origin + '/'}});
        if(error) throw new Error('Google sign-in failed. Please try again.');
      })}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 48 48" className="auth-google-icon">
        <path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.66-.35-3.91H24v7.4h11.02a9.42 9.42 0 0 1-4.08 6.18v5.14h6.61c3.87-3.57 6.06-8.83 6.06-14.81z"/>
        <path fill="#34A853" d="M24 44c5.51 0 10.13-1.83 13.55-4.97l-6.61-5.14c-1.83 1.23-4.17 1.96-6.94 1.96-5.33 0-9.86-3.6-11.48-8.44H5.7v5.3A20 20 0 0 0 24 44z"/>
        <path fill="#FBBC05" d="M12.52 27.41a12 12 0 0 1 0-6.82v-5.3H5.7a20 20 0 0 0 0 17.42l6.82-5.3z"/>
        <path fill="#EA4335" d="M24 12.15c3.01 0 5.71 1.04 7.84 3.08l5.88-5.88C34.12 5.99 29.51 4 24 4A20 20 0 0 0 5.7 15.29l6.82 5.3C14.14 15.75 18.67 12.15 24 12.15z"/>
      </svg><span>{uiText(lang, "Continue with Google")}</span></button>
      {process.env.NEXT_PUBLIC_ENABLE_PHONE_OTP === 'true' && <form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(async()=>{
        if (sent) {
          const {error} = await authClient().auth.verifyOtp({phone:sent,token:otp,type:'sms'});
          if(error) throw new Error('Invalid or expired verification code.');
        } else {
          if(Date.now()<retryAt) throw new Error('Please wait before requesting another code.');
          const number=normalizePhone(phone);
          const {error}=await authClient().auth.signInWithOtp({phone:number});
          if(error) throw new Error('Unable to send a verification code.');
          setSent(number);setRetryAt(Date.now()+60000);
        }
      });}}>
        {!sent ? <input className="auth-map-input w-full rounded-xl border p-3" aria-label={uiText(lang, "Mobile number")} type="tel" autoComplete="tel" placeholder={uiText(lang, "+91 mobile number")} value={phone} onChange={e=>setPhone(e.target.value)} required/> : <input className="w-full rounded-xl border p-3" aria-label={uiText(lang, "Verification code")} inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={e=>setOtp(e.target.value)} pattern="[0-9]{6}" required/>}
        <button disabled={busy || !!configError} className="w-full rounded-xl bg-emerald-700 p-3 text-white">{uiText(lang, sent ? 'Verify OTP' : 'Send OTP')}</button>
        {sent && <button type="button" disabled={busy} onClick={()=>{setSent('');setOtp('');}} className="text-sm text-emerald-800">{uiText(lang, "Change number / request new code")}</button>}
      </form>}
      {(configError||error) && <p role="alert" className="text-sm text-red-700">{uiMessage(lang, configError||error)}</p>}
      <div className="auth-map-guest-row"><button type="button" disabled={busy} className="auth-map-guest text-sm" onClick={()=>setShowLogin(false)}>{uiText(lang, "Continue as guest")}</button></div>
    </div>
  </div>;
}
