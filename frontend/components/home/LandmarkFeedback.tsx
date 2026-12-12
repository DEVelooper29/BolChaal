'use client';

import { AudioLines, CircleCheck, ThumbsUp, ThumbsDown } from 'lucide-react';
import BolChaalArtwork from './BolChaalArtwork';
import styles from './LanguageSetup.module.css';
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
    <div className={styles.overlay + ' ' + styles.feedbackOverlay}>
      <section role="dialog" aria-modal="true" aria-labelledby="landmark-feedback-title" className={styles.panel + ' ' + styles.feedbackPanel}>
        <BolChaalArtwork variant="arrival"/>
        <div className={styles.brand}><span className={styles.brandIcon}><AudioLines size={26} aria-hidden="true"/></span><div><strong>BolChaal.</strong><small>{text('Speak your way there')}</small></div></div>
        <div className={styles.arrivalStatus}>
          <CircleCheck size={16} strokeWidth={2} aria-hidden="true"/>
          <span>{text('Journey complete')}</span>
        </div>
        <div className={styles.heading}>
          <h2 id="landmark-feedback-title">{text('How was the landmark guidance?')}</h2>
          <p>{text('Your feedback helps BolChaal choose more useful landmarks on your next journey.')}</p>
        </div>
        {error && <p role="alert" className={styles.error}>{uiMessage(lang,error)}</p>}
        <div className={styles.feedbackChoices}>
          <button type="button" disabled={saving} onClick={()=>onAnswer(true)} className={styles.feedbackYes}><ThumbsUp size={18} strokeWidth={1.9} aria-hidden="true"/><span>{text('Yes, helpful')}</span></button>
          <button type="button" disabled={saving} onClick={()=>onAnswer(false)} className={styles.feedbackNo}><ThumbsDown size={18} strokeWidth={1.9} aria-hidden="true"/><span>{text('No, not helpful')}</span></button>
        </div>
        <button type="button" disabled={saving} onClick={()=>onAnswer(null)} className={styles.skip}>{text('Skip feedback')}</button>
      </section>
    </div>
  );
}
