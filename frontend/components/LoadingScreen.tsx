import { AudioLines } from 'lucide-react';
import { useUiLanguage } from '@/providers/AuthProvider';
import { uiText } from '@/lib/i18n';

export default function LoadingScreen() {
  const uiLanguage = useUiLanguage();
  const lang = uiLanguage ?? 'English';
  return <main className="bolchaal-splash" aria-label={uiText(lang, "BolChaal startup")}>
    <svg className="splash-map" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.5">
        <path d="M-40 180L210 245 370 200 535 70 780 100 1050 -30M-10 420L260 385 380 490 590 470 820 300 1110 340 1450 190M-40 660L200 590 440 650 640 800 900 730 1130 820 1490 690M160 -20L205 240 260 385 200 590 275 920M430 -20L370 200 380 490 440 650 415 940M730 -30L780 100 820 300 770 550 900 730 865 930M1120 -30L1060 140 1110 340 1030 560 1130 820 1100 940M-10 780L220 735 415 790 650 800M990 100L1220 130 1460 70"/>
        <path d="M0 300L130 325 205 240M260 385L535 305 590 470M440 650L770 550 1030 560 1450 480M820 300L1060 140M1030 560L1270 600 1450 530M1200 0L1220 130 1190 300 1270 600 1250 900M535 70L535 305 590 470 640 800" opacity=".55"/>
      </g>
      <g stroke="#76a58b" strokeWidth="2" opacity=".45"><path d="M-10 780L220 735 440 650 380 490 535 305 780 100 1060 140 1110 340 1450 190" strokeDasharray="5 11"/><circle cx="220" cy="735" r="6" fill="#edf4eb"/><circle cx="1060" cy="140" r="6" fill="#edf4eb"/></g>
    </svg>
    <div className="splash-center" role="status" aria-live="polite">
      <div className="splash-symbol" aria-hidden="true">
        <span className="splash-orbit splash-orbit-outer"/>
        <span className="splash-orbit splash-orbit-inner"/>
        <span className="splash-logo"><AudioLines size={44} strokeWidth={2.2}/></span>
      </div>
      <h1>BolChaal<span>.</span></h1>
      <p className="splash-tagline">{uiText(lang, "Speak your way there.")}</p>
      <div className="splash-progress" aria-hidden="true"><span/></div>
      <p className="splash-status">{uiText(lang, "Getting things ready")}<span aria-hidden="true">…</span></p>
    </div>
    <p className="splash-footer">{uiText(lang, "Voice-first navigation")} <span aria-hidden="true">·</span> {uiText(lang, "Built for Bharat")}</p>
  </main>;
}
