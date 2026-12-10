'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

function nonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
export function AccountChip({ user, disabled, onSignOut }: { user: User; disabled: boolean; onSignOut: () => Promise<void> }) {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  const metadata = user.user_metadata ?? {};
  const name = nonEmpty(metadata.full_name) || nonEmpty(metadata.name) || nonEmpty(user.email?.split('@')[0]) || 'Account';
  const photo = nonEmpty(metadata.avatar_url) || nonEmpty(metadata.picture);
  const avatar = photo.startsWith('https://') ? photo : '';
  const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('');
  const [failedPhoto, setFailedPhoto] = useState('');
  const [open, setOpen] = useState(false);
  const [menuLeft, setMenuLeft] = useState(12);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const alignMenu = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (rect) {
        const width = Math.min(256, window.innerWidth - 24);
        setMenuLeft(Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)));
      }
    };
    alignMenu();
    window.addEventListener('resize', alignMenu);
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { window.removeEventListener('resize', alignMenu); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  const accountAvatar = (large = false) => <span className={'home-account-avatar' + (large ? ' home-account-avatar-large' : '')} aria-hidden="true">{initials}{avatar && avatar !== failedPhoto && <img src={avatar} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhoto(avatar)}/>}</span>;
  const toggleMenu = () => {
    const rect = trigger.current?.getBoundingClientRect();
    const width = Math.min(256, window.innerWidth - 24);
    if (rect) setMenuLeft(Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)));
    setOpen(value => !value);
  };
  return <div className="home-account" ref={root}>
    <button ref={trigger} type="button" className="home-account-trigger" aria-label={'Account: ' + name} aria-expanded={open} onClick={toggleMenu}>
      {accountAvatar()}
      <span className="home-account-name" title={name}>{name}</span>
      <ChevronDown className="home-account-chevron" size={14} aria-hidden="true"/>
    </button>
    {open && <div className="home-account-menu" style={{ left: menuLeft - (root.current?.getBoundingClientRect().left ?? menuLeft) }}>
      <div className="home-account-menu-identity">
        {accountAvatar(true)}
        <div className="home-account-menu-details">
          <strong title={name}>{name}</strong>
          {user.email && <span title={user.email}>{user.email}</span>}
        </div>
      </div>
      <div className="home-account-menu-actions">
        <button type="button" disabled={disabled} onClick={() => { setOpen(false); void onSignOut(); }}><LogOut size={16} strokeWidth={1.8} aria-hidden="true"/><span>{uiText(lang, 'Sign out')}</span></button>
      </div>
    </div>}
  </div>;
}
